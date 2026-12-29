import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PageContainer, PageHeader } from '../../../shared/ui'
import { ConnectionsTab } from '../../developer/components/ConnectionsTab'
import { PlacesTab } from '../components/PlacesTab'
import { AppearanceTab } from '../components/AppearanceTab'
import { FoodTab } from '../components/FoodTab'
import { ProfileTab } from '../components/ProfileTab'
import { ApisTab } from '../components/ApisTab'
import { CalendarTab } from '../components/CalendarTab'
import { SettingsHeroArt } from '../components/SettingsHeroArt'
import { NotificationSettingsTab } from '../../notifications/components/NotificationSettings'
import { useNoticeThingLanding } from '../../notifications/hooks/useNoticeThingLanding'
import { useEntityModal } from '../../../shared/modals'
import { useNoticeKind } from '../../notifications/hooks/useNotifications'
import { movedNoticeTab, noticeIdFromSearch } from '../../notifications/noticeLanding'
import { PageTabs } from '../../../shared/components/PageTabs'

type Tab = 'places' | 'profile' | 'appearance' | 'notifications' | 'food' | 'calendar' | 'subscriptions' | 'apis'

const TABS: { id: Tab; label: string }[] = [
  { id: 'places', label: 'Places' },
  { id: 'profile', label: 'Profile' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'food', label: 'Food' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'subscriptions', label: 'Subscriptions' },
  { id: 'apis', label: 'Integrations and APIs' },
]

/** /settings — Places · Profile · Appearance · Notifications · Food · Calendar · Subscriptions · Integrations and APIs, the tab kept in ?tab=.
 *  The old `?tab=integrations` (the Subscriptions tab's earlier id) still opens Subscriptions. A repeating iPhone event's
 *  old address (`?tab=subscriptions&series=<uuid>`, in pushes and notices sent before the iPhone calendars moved to
 *  Calendar on 11.12.2026) opens Calendar, where its sheet is; so does an older push of the import's other notices
 *  (`tab=subscriptions&notice=<id>` of a calendar's repeating events, held deletes or changes — no `series=`): the
 *  notice's kind is read by its id and only those three kinds move (review, 14.12.2026). */
export function SettingsPage() {
  const [params, setParams] = useSearchParams()
  const movedSeries = params.get('tab') === 'subscriptions' && params.has('series')
  const raw = movedSeries ? 'calendar' : params.get('tab') === 'integrations' ? 'subscriptions' : params.get('tab')
  const tab: Tab = TABS.some(t => t.id === raw) ? raw as Tab : 'places'
  // The address follows (replaced, `series=` kept), once the shell has taken a push's `notice=` out — the two never
  // write the address over each other (useNoticeLanding).
  const noticeIn = params.has('notice') || params.has('notices')
  useEffect(() => {
    if (movedSeries && !noticeIn) setParams(p => { const n = new URLSearchParams(p); n.set('tab', 'calendar'); return n }, { replace: true })
  }, [movedSeries, noticeIn, setParams])
  // An older import notice's push on Subscriptions: its id is kept as it lands (the shell takes notice= out at once),
  // its kind read, and the tab moves to Calendar once — never again for that id (the owner may open Subscriptions).
  const landingId = params.get('tab') === 'subscriptions' ? noticeIdFromSearch(params) : null
  const [landed, setLanded] = useState(landingId)
  if (landingId && landingId !== landed) setLanded(landingId)
  const landedKind = useNoticeKind(landed).data
  const moved = useRef<string | null>(null)
  useEffect(() => {
    if (!landed || moved.current === landed || noticeIn || movedNoticeTab(params.get('tab'), landedKind) !== 'calendar') return
    moved.current = landed
    setParams(p => { const n = new URLSearchParams(p); n.set('tab', 'calendar'); return n }, { replace: true })
  }, [landed, landedKind, noticeIn, params, setParams])

  // A renewal's notice (254): its subscription opens over the tab.
  const modal = useEntityModal()
  useNoticeThingLanding('sub', id => modal.open({ kind: 'subscription', id }))

  function selectTab(next: Tab) {
    // Keep other params (a Strava OAuth return lands on ?tab=subscriptions&code=…), but not the card a notice landed on.
    setParams(p => { p.set('tab', next); p.delete('card'); return p }, { replace: true })
  }

  return (
    <PageContainer>
      {/* The header band is the page's width, like every page's (THEME §6.3): it never resizes between tabs. */}
      <PageHeader title="Settings" art={<SettingsHeroArt />}>
            <PageTabs label="Settings sections" follow tabs={TABS} value={tab} onChange={selectTab} />
      </PageHeader>

      {tab === 'places' && <PlacesTab />}
      {tab === 'profile' && <ProfileTab />}
      {tab === 'appearance' && <AppearanceTab />}
      {tab === 'notifications' && <NotificationSettingsTab />}
      {tab === 'food' && <FoodTab />}
      {tab === 'calendar' && <CalendarTab />}
      {tab === 'subscriptions' && <ConnectionsTab />}
      {tab === 'apis' && <ApisTab />}
    </PageContainer>
  )
}
