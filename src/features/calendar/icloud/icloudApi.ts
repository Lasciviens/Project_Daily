// iCloud Calendar, Phase 1 — the Apple check (docs/integrations/icloud-caldav.md).
// Every call goes through the `icloud-calendar` function: the app-specific
// password is sent once (connect) and is never read back.
import { supabase } from '../../../integrations/supabase/client'
import { parseFunctionErrorBody } from '../../../shared/utils/functionError'
import { requireUser } from '../../../shared/utils/requireUser'
import type { DrainItemRef } from '../areas/appleSendRules'
import type { AreaKey } from '../areas/calendarAreas'
import { FreshSignInClock, isFreshSignInRefusal } from './freshSignIn'

export interface ICloudStatus {
  connected:    boolean
  /** "o…@example.com" */
  appleId?:     string
  connectedAt?: string
  lastError?:   string | null
  hasTest?:     boolean
  /** The test calendar is the one the app made (Remove deletes it whole), not one the owner made. */
  testIsApps?:  boolean
  /** The last Apple check, kept on the server so the card still shows it after a trip to the Calendar app. */
  lastCheck?:   ICloudCheck | null
  /** Which areas have their calendar in iCloud (Settings → Calendar, 172). */
  areas?:       Partial<Record<AreaKey, { ready: boolean }>>
  /** The stored app-specific password is sealed (AES-GCM). */
  passwordSealed?: boolean
  /** Changes from Apple Calendar (2c), per area calendar read so far: when last read, and its last problem. */
  readBack?: Partial<Record<AreaKey, { syncedAt: string | null; problem: string | null }>>
  /** Events that couldn't be sent yet (each item's own problem, tried again later): how many, and the newest reason. */
  notSent?: { count: number; reason: string | null } | null
}

/** Create in Apple Calendar: what happened to each area's calendar. */
export interface ICloudSetup {
  areas: { area: AreaKey; name: string; state: 'created' | 'updated' | 'found' | 'off' | 'failed'; detail?: string }[]
}

/** One drain of the queue (2b): what happened to each item; busy = another run is sending it right now. */
export type ICloudDrain = { busy: true } | {
  /** Written to Apple Calendar. */
  put: number
  /** Its Apple copy stays: it waits for the Google Task that replaces it, or its area is off. */
  kept: number
  removed: number
  none: number
  failed: number
  /** Still queued (failed ones wait for their retry, the rest for the next run). */
  waiting: number
  /** Changes made in Apple Calendar read back first (2c): how many the app took, and calendars renamed there. */
  readBack?: { applied: number; ignored: number; failed: number; calendars: number; calendarsRenamed: number; problem: string | null }
  /** The rows a save named, in its order: what happened to each (checked where it enters, appleSendRules.outcomeFor). */
  items?: unknown
}

/** An area's items for Apple Calendar: counted (dryRun) or queued. partial = more than one call reads. */
export interface ICloudMove { slots: number; plans: number; queued: boolean; partial: boolean }

export interface ICloudStep { step: string; ok: boolean; detail: string }

export interface ICloudCheckEvent {
  key:     string
  label:   string
  written: boolean
  status:  number
  /** What iCloud kept of the features this event carries (null: not read back). */
  kept:    Record<string, boolean> | null
}

export interface ICloudCheck {
  steps:          ICloudStep[]
  calendar?:      string
  /** yyyy-MM-dd: the day the test events are on. */
  day?:           string
  needsCalendar?: boolean
  message?:       string
  events?:        ICloudCheckEvent[]
}

export interface ICloudChanges {
  tokenWorked: boolean
  message?:    string
  changes:     { kind: 'changed' | 'removed'; title: string; starts: string }[]
}

export interface ICloudReadRow {
  calendar:   string
  /** The calendar's own colour (#RRGGBB) as Apple Calendar shows it. */
  color:      string | null
  /** HH:MM on the Oslo clock; null = all day. */
  time:       string | null
  title:      string
  repeats:    boolean
  invitation: boolean
  /** A zone the server didn't know: the time is as written there. */
  zone:       string | null
  /** yyyy-MM-dd: began before this day (a trip), or where a series began. */
  since:      string | null
}

/** Read my calendars: the owner's own iCloud calendars, today and the next 6 days. Shown, never stored. */
export interface ICloudRead {
  fromDay:   string
  toDay:     string
  /** iCloud split repeating events into their days; null = nothing repeats this week. */
  expanded:  boolean | null
  calendars: { name: string; color: string | null; count: number; problem: string | null }[]
  /** Calendars past the read limit. */
  skipped:   number
  /** No calendar found: what iCloud listed, by kind only ("collection calendar [VTODO]"). */
  listing?:  string[] | null
  days:      { day: string; events: ICloudReadRow[]; more: number }[]
  /** Repeating events iCloud gave as one series (their days not worked out). */
  series:    ICloudReadRow[]
}

/** One call of the `icloud-calendar` function; its own refusal text, else a plain one. */
export async function call<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('icloud-calendar', { body: { action, ...extra } })
  if (error) {
    const body = await parseFunctionErrorBody(error)
    const message = typeof body?.error === 'string' ? body.error : 'iCloud could not be reached'
    // Refused for an old sign-in: this token never reads fresh again here, so the card asks for the password.
    if (isFreshSignInRefusal(message)) clock.refusedWith((await supabase.auth.getSession()).data.session?.access_token ?? null)
    throw new Error(message)
  }
  return data as T
}

export const fetchICloudStatus = () => call<ICloudStatus>('status')
export const connectICloud = (appleId: string, appPassword: string) => call<ICloudStatus>('connect', { appleId, appPassword })
/** A new app-specific password for the Apple ID already connected (the server keeps the Apple ID). */
export const renewICloudPassword = (appPassword: string) => call<ICloudStatus>('connect', { renew: true, appPassword })

export { FRESH_SIGN_IN_MS, isFreshSignInRefusal } from './freshSignIn'

/** This page's memory of the session's tokens (freshSignIn.ts): when each was received, a confirm's to trust once, and
 *  one the server refused. */
const clock = new FreshSignInClock()

/** Whether this session signed in with the password recently enough to connect: read from the token's `amr` claim on
 *  the token's own clock (its `iat`), never the phone's — so a phone whose clock is off never loops on the password
 *  (review, 14.12.2026), and the owner signs in again BEFORE making an Apple password (Apple shows it only once). */
export async function signedInFreshly(): Promise<boolean> {
  const { data } = await supabase.auth.getSession()
  return clock.fresh(data.session?.access_token, Date.now())
}

/** The fresh sign-in, asked where it is needed (owner, 12.12.2026: "it asks me to sign out and in all the time"):
 *  a password sign-in with this account's own email gives the session a new `amr` password entry — the same as
 *  signing out and in, without leaving the screen. Supabase answers the wrong password and its own rate limits. The
 *  password is passed straight to Supabase: never kept, never logged (the hook sets logPayload: false). */
export async function confirmPassword(password: string): Promise<void> {
  const { email } = await requireUser()
  if (!email) throw new Error('Not signed in — sign in again')
  const { data: signedIn, error } = await supabase.auth.signInWithPassword({ email, password })
  // Supabase's own words (its rate limit included); only its wrong-password code reads plainly.
  if (error) throw new Error(error.code === 'invalid_credentials' ? 'Wrong password' : error.message)
  // The new token counts from now and is trusted once, for the tap that asked (its iat is the sign-in itself).
  if (signedIn.session?.access_token) clock.received(signedIn.session.access_token, Date.now())
}
export const disconnectICloud = () => call<ICloudStatus>('disconnect')
export const runICloudCheck = () => call<ICloudCheck>('check')
export const fetchICloudChanges = () => call<ICloudChanges>('changes')
export const readICloudCalendars = () => call<ICloudRead>('read')
export const setupICloudCalendars = () => call<ICloudSetup>('setup')
/** `look`: also bring calendar names and colours back from the iPhone (the app's opening; a save skips it, for speed).
 *  `items`: the rows a save queued (at most 3, the item itself last) — they go first, and the answer says what
 *  happened to each. */
export const drainICloudQueue = (look = false, items?: DrainItemRef[]) => call<ICloudDrain>('drain', items?.length ? { look, items } : { look })
/** Where the items come from: today on, or every day they have. */
export const moveAreaToApple = (area: AreaKey, from: 'today' | 'all', dryRun: boolean) => call<ICloudMove>('move', { area, from, dryRun })
/** What Remove took: the whole calendar the app made, or only the check's events from one the owner made. */
export const removeICloudTest = () => call<{ removed: 'calendar' | 'events' | null; message?: string }>('remove')

