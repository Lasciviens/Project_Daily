import { supabase } from '../../integrations/supabase/client'

// This browser's Web Push subscription and the account's devices (migration 223; docs/features/notifications.md →
// Devices). One row per install: the install's id is made once and kept in this browser. It names the install, not the
// account, so signing out keeps it (src/security/accountState.ts): every row belongs to the signed-in account, and
// another account on this install saves and lists its own rows only. The browser never reads a device's address or
// keys back: the list (push_devices) answers safe fields, a removal and its Undo flip a flag on the server.

const DEVICE_ID_KEY = 'lasci.push.deviceId'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
let pageDeviceId: string | null = null

const functionMissing = (e: { code?: string } | null) => e?.code === 'PGRST202' || e?.code === '42883'

/** This install's id, read and checked (a value that isn't a uuid is replaced); `make` creates one when there is none.
 *  Without storage it lives as long as the page. */
export function thisDeviceId(make = true): string | null {
  try {
    const kept = localStorage.getItem(DEVICE_ID_KEY)
    if (kept && UUID.test(kept)) return kept.toLowerCase()
    if (!make) return null
    const made = crypto.randomUUID()
    localStorage.setItem(DEVICE_ID_KEY, made)
    return made
  } catch {
    if (!make) return pageDeviceId
    pageDeviceId ??= typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : null
    return pageDeviceId
  }
}

export type PushSaveAnswer = 'saved' | 'removed'

/**
 * Saves this install's subscription (one row per install; its older ones go). `turnOn`: the owner turned notifications
 * on here — a removal from the devices list is over. Without it (the app's start) an install removed from the list is
 * answered 'removed' and nothing is written.
 */
export async function savePushSubscription(sub: PushSubscription, turnOn: boolean): Promise<PushSaveAnswer> {
  const keys = sub.toJSON().keys
  if (!keys?.p256dh || !keys?.auth) throw new Error('The browser gave no keys for its push subscription')
  const { data, error } = await supabase.rpc('push_subscription_save', {
    p_device_id: thisDeviceId(),
    p_endpoint: sub.endpoint,
    p_p256dh: keys.p256dh,
    p_auth: keys.auth,
    p_user_agent: navigator.userAgent,
    // iPadOS asks for the desktop site with a Mac's user agent; its touch screen tells it apart (223).
    p_touch: (navigator.maxTouchPoints ?? 0) > 1,
    p_turn_on: turnOn,
  })
  if (!error) return data === 'removed' ? 'removed' : 'saved'
  if (!functionMissing(error)) throw error
  // Before migration 223: the old upsert by address. Remove this fallback once 223 is live.
  const old = await supabase.from('push_subscriptions').upsert({
    endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth, user_agent: navigator.userAgent,
  }, { onConflict: 'user_id,endpoint' })
  if (old.error) throw old.error
  return 'saved'
}

/** This install's rows go (notifications turned off here, signing out, a removal this install was told about). */
export async function forgetPushSubscription(endpoint: string | null): Promise<void> {
  const { error } = await supabase.rpc('push_subscription_forget', { p_device_id: thisDeviceId(false), p_endpoint: endpoint })
  if (!error) return
  if (!functionMissing(error) || !endpoint) throw error
  // Before migration 223: the row of this address. Remove this fallback once 223 is live.
  const old = await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint)
  if (old.error) throw old.error
}

export type PushDeviceKind = 'mobile' | 'desktop'

/** One subscribed device as the list shows it: never its address, keys or user agent. */
export interface PushDevice {
  id: string
  kind: PushDeviceKind
  /** Fixed words built by the database ("iPhone", "Mac · Chrome"). */
  name: string
  addedAt: string
  lastSeenAt: string
  thisDevice: boolean
  /** Its login still holds (140): a device signed out gets no push either. */
  signedIn: boolean
}

const isDate = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v))

/** The database's answer, checked where it enters: a row of the wrong shape is left out. */
export function pushDeviceFromRow(r: unknown): PushDevice | null {
  if (!r || typeof r !== 'object') return null
  const o = r as Record<string, unknown>
  if (typeof o.id !== 'string' || !UUID.test(o.id)) return null
  if (o.device_kind !== 'mobile' && o.device_kind !== 'desktop') return null
  if (typeof o.device_name !== 'string' || !o.device_name || o.device_name.length > 60) return null
  if (!isDate(o.created_at) || !isDate(o.last_seen_at)) return null
  return {
    id: o.id, kind: o.device_kind, name: o.device_name, addedAt: o.created_at, lastSeenAt: o.last_seen_at,
    thisDevice: o.this_device === true, signedIn: o.signed_in === true,
  }
}

/** The account's subscribed devices, this one first; null before migration 223 (the list is not shown). */
export async function fetchPushDevices(): Promise<PushDevice[] | null> {
  const { data, error } = await supabase.rpc('push_devices', { p_device_id: thisDeviceId(false) })
  if (error) {
    if (functionMissing(error)) return null
    throw error
  }
  return (Array.isArray(data) ? data : []).map(pushDeviceFromRow).filter((d): d is PushDevice => d !== null)
}

const notApplied = () => new Error('Migration 223 is not applied yet: devices can\'t be removed')

/** Removes devices from the list (no push, not listed); answers the ids it removed. */
export async function removePushDevices(ids: readonly string[]): Promise<string[]> {
  const { data, error } = await supabase.rpc('push_devices_remove', { p_ids: [...ids] })
  if (error) throw functionMissing(error) ? notApplied() : error
  return Array.isArray(data) ? data.filter((x): x is string => typeof x === 'string') : []
}

/** The removal's Undo; answers how many came back. */
export async function restorePushDevices(ids: readonly string[]): Promise<number> {
  const { data, error } = await supabase.rpc('push_devices_restore', { p_ids: [...ids] })
  if (error) throw functionMissing(error) ? notApplied() : error
  return typeof data === 'number' ? data : 0
}
