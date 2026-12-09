import { useState, useEffect, useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from '../../app/store'
import { qk } from '../query/keys'
import { forgetPushSubscription, savePushSubscription } from '../push/pushApi'

// Web Push subscription lifecycle for the installed PWA. Requests permission,
// subscribes via the browser PushManager with our VAPID public key, and saves
// the subscription as this install's one row (push_subscription_save, 223). The
// push-send edge function later signs a VAPID push to it — to phones only
// (owner, 09.12.2026: "Push only to mobile."). iOS only supports this in a
// home-screen-installed PWA (not a Safari tab).
const VAPID_PUBLIC = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  const arr = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i)
  return arr
}

export function usePushNotifications() {
  const supported = typeof window !== 'undefined'
    && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)
  const qc = useQueryClient()

  useEffect(() => {
    if (!supported) return
    navigator.serviceWorker.ready
      .then(reg => reg.pushManager.getSubscription())
      .then(sub => setEnabled(!!sub))
      .catch(() => { /* not ready yet */ })
  }, [supported])

  const enable = useCallback(async () => {
    if (!supported) { toast.error('Push notifications are not supported on this device (added as a PWA?)'); return }
    if (!VAPID_PUBLIC) { toast.error('VAPID public key is not configured'); return }
    setBusy(true)
    try {
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') { toast.error('Notification permission was not granted'); return }
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        // cast: TS's DOM lib types applicationServerKey as ArrayBufferView<ArrayBuffer>,
        // but a plain Uint8Array is Uint8Array<ArrayBufferLike> — same bytes at runtime.
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC) as BufferSource,
      })
      // Turned on here: a removal of this device from the list is over.
      await savePushSubscription(sub, true)
      setEnabled(true)
      toast.success('Notifications enabled ✓')
    } catch (e) {
      toast.error((e as Error).message ?? 'Could not enable notifications')
    } finally {
      setBusy(false)
      void qc.invalidateQueries({ queryKey: qk.pushDevices.all })
    }
  }, [supported, qc])

  const disable = useCallback(async () => {
    if (!supported) return
    setBusy(true)
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      if (sub) {
        // The browser's unsubscribe is what stops the pushes: a row left behind is answered 410 and pruned by push-send.
        await forgetPushSubscription(sub.endpoint).catch(() => undefined)
        await sub.unsubscribe()
      }
      setEnabled(false)
      toast.success('Notifications turned off')
    } catch (e) {
      toast.error((e as Error).message ?? 'Could not turn off notifications')
    } finally {
      setBusy(false)
      void qc.invalidateQueries({ queryKey: qk.pushDevices.all })
    }
  }, [supported, qc])

  return { supported, enabled, busy, enable, disable }
}
