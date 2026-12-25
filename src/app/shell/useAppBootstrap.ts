import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAutoRefreshCalendarToken } from '../../features/calendar/hooks/useCalendar'
import { useICloudDrainOnOpen } from '../../features/calendar/hooks/useICloudDrainOnOpen'
import { useGoogleTasksBackgroundSync } from '../../features/todo/hooks/useGoogleTasksSync'
import { useRepeatDaysOnOpen } from '../../features/items/useItems'
import { useFootballSyncOnOpen } from '../../features/football/hooks/footballSync'
import { refreshThisDevicePush } from '../../security/accountState'
import { useNoticeLanding } from '../../features/notifications/hooks/useNoticeLanding'
import { qk } from '../../shared/query/keys'

/**
 * App-wide side effects that must run on every shell route, whatever is on
 * screen. Called once by AppShell, through AppBootstrap: once the sign-in is
 * confirmed, not while it is renewed — most of them run once, and without the
 * server they would give up and not run again. (The Calendar token refresh used to hide
 * inside SettingsMenu, so moving the menu would have silently stopped it.)
 * Full-screen routes outside the shell (/games) should call this too.
 */
export function useAppBootstrap() {
  useAutoRefreshCalendarToken()
  // Google Tasks → app when the app opens or returns to the front (throttled).
  useGoogleTasksBackgroundSync()
  // Areas on Apple Calendar (2b-2): what waits for it goes now (the timer catches the rest).
  useICloudDrainOnOpen()
  // A repeat's day is a task on its day (156): the hourly job's fallback when the app opens.
  useRepeatDaysOnOpen()
  // Football (163): a subscribed team's coming matches into the day; a moved kick-off moves its item.
  useFootballSyncOnOpen()
  // A push opened the app: the notices it delivered are read (217; their ids ride in its address).
  useNoticeLanding()
  // Keeps this device's morning brief tied to the current login (security audit); 223: one row per install, and a
  // device removed from Settings → Notifications lets go here. The devices list then reads the saved row.
  const qc = useQueryClient()
  useEffect(() => {
    void refreshThisDevicePush().then(changed => { if (changed) void qc.invalidateQueries({ queryKey: qk.pushDevices.all }) })
  }, [qc])
}
