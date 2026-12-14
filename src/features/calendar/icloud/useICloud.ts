import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '../../../app/store'
import { useMutationWithFeedback } from '../../../shared/hooks/useMutationWithFeedback'
import { qk, STALE } from '../../../shared/query'
import { refreshThisDevicePush } from '../../../security/accountState'
import { confirmPassword, connectICloud, isFreshSignInRefusal, disconnectICloud, fetchICloudChanges, fetchICloudStatus, readICloudCalendars, removeICloudTest, renewICloudPassword, runICloudCheck, setupICloudCalendars, signedInFreshly, type ICloudStatus } from './icloudApi'

export function useICloudStatus(opts: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: qk.icloud.status(), queryFn: fetchICloudStatus, staleTime: STALE.default, enabled: opts.enabled ?? true })
}

/** Whether this session may connect iCloud now (a password sign-in in the last 10 minutes); read fresh each time. */
export function useSignedInFreshly() {
  return useQuery({ queryKey: qk.icloud.freshSignIn(), queryFn: signedInFreshly, staleTime: STALE.live, refetchInterval: STALE.live })
}

/** Asked at the tap: the session's token read now, never the last 30-second answer (so the server never refuses a tap
 *  the card let through because its copy was old). */
export function useFreshNow() {
  const qc = useQueryClient()
  return () => qc.fetchQuery({ queryKey: qk.icloud.freshSignIn(), queryFn: signedInFreshly, staleTime: 0 })
}

/** The sign-in password, asked right where an iCloud action needs a fresh sign-in (FreshSignInNote). `retried`: the
 *  tap that asked runs again at once and reports its own result; otherwise "Password confirmed" says it (the form
 *  that was waiting shows, or the buttons work again). A wrong password is toasted (confirmPassword's words). */
export function useConfirmPassword({ retried }: { retried: boolean }) {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'icloud_confirm_password',
    mutationFn: (password: string) => confirmPassword(password),
    ...(retried ? { silent: 'the retried action reports its result' } : { successMessage: 'Password confirmed' }),
    onSuccess: () => {
      qc.setQueryData(qk.icloud.freshSignIn(), true)
      // The sign-in made a new login session: this device's push subscription is saved again under it (140 stamps the
      // login; a device whose old login ends would otherwise stop getting pushes). Best effort, in the background.
      void refreshThisDevicePush().then(changed => { if (changed) void qc.invalidateQueries({ queryKey: qk.pushDevices.all }) })
    },
    // The password never reaches the error log, and leaves TanStack's mutation cache as soon as it settles (guardian).
    logPayload: false,
    gcTime: 0,
  })
}

export function useConnectICloud() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'icloud_connect',
    // renew: a new app-specific password for the Apple ID already connected.
    mutationFn: ({ appleId, appPassword, renew }: { appleId: string; appPassword: string; renew?: boolean }) =>
      renew ? renewICloudPassword(appPassword) : connectICloud(appleId, appPassword),
    successMessage: (s: ICloudStatus, v) => v.renew ? 'New app password saved' : `iCloud connected · ${s.appleId ?? ''}`.trim(),
    onSuccess: s => qc.setQueryData(qk.icloud.status(), s),
    // Refused for an old sign-in (the phone's view and the server's differed): the form asks for the password again.
    onError: (e: unknown) => { if (isFreshSignInRefusal(e)) qc.setQueryData(qk.icloud.freshSignIn(), false) },
    // The app-specific password never reaches the error log.
    logPayload: false,
    invalidates: [qk.icloud.all],
  })
}

/** A failed call may have left a new "Last problem" on the server: the status reads it again. */
function useRefreshStatus() {
  const qc = useQueryClient()
  return () => { void qc.invalidateQueries({ queryKey: qk.icloud.all }) }
}

export function useDisconnectICloud() {
  const qc = useQueryClient()
  return useMutationWithFeedback({
    action: 'icloud_disconnect',
    mutationFn: () => disconnectICloud(),
    successMessage: 'iCloud disconnected · revoke the app-specific password at account.apple.com too',
    onSuccess: s => qc.setQueryData(qk.icloud.status(), s),
    invalidates: [qk.icloud.all],
  })
}

/** The check's own panel shows each step; the toast says how it went in one line. */
export function useRunICloudCheck() {
  const refresh = useRefreshStatus()
  return useMutationWithFeedback({
    action: 'icloud_check',
    mutationFn: () => runICloudCheck(),
    successMessage: r => {
      if (r.needsCalendar) return 'iCloud check: no test calendar (the sync doesn’t use it) — see the card'
      const failed = r.steps.filter(s => !s.ok).length
      return failed ? `iCloud check: ${failed} step${failed === 1 ? '' : 's'} failed — see the card` : 'iCloud check done · look at your iPhone and Mac'
    },
    invalidates: [qk.icloud.all],
    onError: refresh,
  })
}

export function useICloudChanges() {
  const refresh = useRefreshStatus()
  return useMutationWithFeedback({
    action: 'icloud_changes',
    mutationFn: () => fetchICloudChanges(),
    successMessage: r => !r.tokenWorked ? 'iCloud did not answer "what changed"' : r.changes.length ? `${r.changes.length} change${r.changes.length === 1 ? '' : 's'} from iCloud` : 'No changes from iCloud yet',
    invalidates: [qk.icloud.all],
    onError: refresh,
  })
}

/** Read-only: the week in the owner's iCloud calendars, kept only on screen. */
export function useReadICloud() {
  const refresh = useRefreshStatus()
  return useMutationWithFeedback({
    action: 'icloud_read',
    mutationFn: () => readICloudCalendars(),
    successMessage: r => {
      const events = r.days.reduce((n, d) => n + d.events.length + d.more, 0) + r.series.length
      const failed = r.calendars.filter(c => c.problem).length
      return `Read ${events} event${events === 1 ? '' : 's'} from ${r.calendars.length} calendar${r.calendars.length === 1 ? '' : 's'}${failed ? ` · ${failed} couldn't be read` : ''}`
    },
    invalidates: [qk.icloud.all],
    onError: refresh,
  })
}

const calendars = (n: number) => `${n} calendar${n === 1 ? '' : 's'}`

/** Create / update in Apple Calendar (Settings → Calendar): each area's calendar made or brought up to date.
 *  All made: a success toast. Any not made: a warning naming them (the rows say why). */
export function useSetupICloudCalendars() {
  const refresh = useRefreshStatus()
  return useMutationWithFeedback({
    action: 'icloud_setup',
    mutationFn: () => setupICloudCalendars(),
    successMessage: r => {
      if (r.areas.some(a => a.state === 'failed')) return undefined
      return `Apple Calendar: ${calendars(r.areas.filter(a => a.state !== 'off').length)} ready`
    },
    onSuccess: r => {
      const failed = r.areas.filter(a => a.state === 'failed')
      if (!failed.length) return
      const ready = r.areas.filter(a => a.state !== 'off' && a.state !== 'failed').length
      toast.warning(`Apple Calendar: ${calendars(ready)} ready · not made: ${failed.map(a => a.name).join(', ')}`)
    },
    invalidates: [qk.icloud.all],
    onError: refresh,
  })
}

export function useRemoveICloudTest() {
  const refresh = useRefreshStatus()
  return useMutationWithFeedback({
    action: 'icloud_remove_test',
    mutationFn: () => removeICloudTest(),
    successMessage: r => r.removed === 'calendar' ? 'Test calendar removed from iCloud'
      : r.removed === 'events' ? 'Test events removed from iCloud · your calendar stays'
      : r.message ?? 'Nothing to remove',
    invalidates: [qk.icloud.all],
    onError: refresh,
  })
}
