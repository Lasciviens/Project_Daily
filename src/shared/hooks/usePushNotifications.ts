import { useQuery, useQueryClient } from '@tanstack/react-query'
import { qk } from '../query/keys'
import { STALE } from '../query/stale'
import { useMutationWithFeedback } from './useMutationWithFeedback'
import { useThisDeviceKind } from './usePushDevices'
import { SUBSCRIBED_WAIT_MS, forgetPushSubscription, readSubscribedWithin, readThisSubscription, savePushSubscription } from '../push/pushApi'

// Web Push subscription lifecycle for the installed PWA. Requests permission,
// subscribes via the browser PushManager with our VAPID public key, and saves
// the subscription as this install's one row (push_subscription_save, 223). The
// push-send edge function later signs a VAPID push to it — to mobile devices
// only (owner, 09.12.2026: "Push only to mobile."); `mobile` is this device's
// kind by the database's own rule, so a computer shows that instead of a switch
// that would never bring a push. iOS only supports this in a home-screen-installed
// PWA (not a Safari tab). Whether this browser is subscribed is one query every
// switch reads (qk.pushDevices.subscription), so a let-go at the app's start
// (accountState.refreshThisDevicePush) or a change in one switch shows in all.
const VAPID_PUBLIC = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  const arr = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i)
  return arr
}

const pushSupported = () => typeof window !== 'undefined'
  && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** Whether this browser holds a push subscription — the push switch's own state; undefined while it is read, or where
 *  push isn't supported. One query for every switch and for the app icon's badge (useAppIconBadge), which follows it. */
export function useThisDeviceSubscribed(): boolean | undefined {
  return useQuery<boolean | null>({
    queryKey: qk.pushDevices.subscription(),
    // Never an endless read: the bell runs this on every page, and a read that never ends holds back the app's
    // background loading (22.12.2026). No worker ready in time is "not known yet" (null); it is read again when one is.
    queryFn: ({ client }) => readSubscribedWithin(SUBSCRIBED_WAIT_MS, () => { void client.invalidateQueries({ queryKey: qk.pushDevices.subscription() }) }),
    enabled: pushSupported(),
    staleTime: STALE.never,
    // Not kept on the device: the browser's own answer is the truth at every start.
    gcTime: 0,
    // The bell reads this on every page (the badge), so the answer stays in memory: a switch that comes on screen still
    // asks the browser again, as it did when each one started its own read.
    refetchOnMount: 'always',
  }).data ?? undefined
}

export function usePushNotifications() {
  const supported = pushSupported()
  const qc = useQueryClient()
  const kind = useThisDeviceKind()
  const subscribed = useThisDeviceSubscribed()
  const setSubscribed = (on: boolean) => qc.setQueryData(qk.pushDevices.subscription(), on)

  const turnOn = useMutationWithFeedback<void, void>({
    action: 'push_turn_on',
    successMessage: 'Notifications enabled ✓',
    errorFallback: 'Could not enable notifications',
    // The subscription's keys are the browser's own: never into the error log.
    logPayload: false,
    mutationFn: async () => {
      if (!supported) throw new Error('Push notifications are not supported on this device (added as a PWA?)')
      if (!VAPID_PUBLIC) throw new Error('VAPID public key is not configured')
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') throw new Error('Notification permission was not granted')
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        // cast: TS's DOM lib types applicationServerKey as ArrayBufferView<ArrayBuffer>,
        // but a plain Uint8Array is Uint8Array<ArrayBufferLike> — same bytes at runtime.
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC) as BufferSource,
      })
      // Turned on here: a removal of this device from the list is over.
      await savePushSubscription(sub, true)
    },
    onSuccess: () => setSubscribed(true),
    invalidates: [qk.pushDevices.list()],
  })

  const turnOff = useMutationWithFeedback<void, void>({
    action: 'push_turn_off',
    successMessage: 'Notifications turned off',
    errorFallback: 'Could not turn off notifications',
    mutationFn: async () => {
      const sub = await readThisSubscription()
      // The account forgets this install first: if that fails, nothing changed and the error says so.
      await forgetPushSubscription(sub?.endpoint ?? null)
      if (sub) await sub.unsubscribe()
    },
    onSuccess: () => setSubscribed(false),
    invalidates: [qk.pushDevices.list()],
  })

  return {
    supported,
    /** false: a computer — pushes go to mobile devices only. Undefined until known. */
    mobile: kind === undefined ? undefined : kind === 'mobile',
    enabled: subscribed === true,
    busy: turnOn.isPending || turnOff.isPending,
    // Each reports its own result (toast); the promise never rejects for the caller.
    enable: () => turnOn.mutateAsync().catch(() => undefined),
    disable: () => turnOff.mutateAsync().catch(() => undefined),
  }
}
