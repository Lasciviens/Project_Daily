// Hevy's workout pictures (migration 243): a workout's images and video stills. A body measurement's progress
// picture is not read at all (the owner's decision, 22.12.2026 — docs/integrations/hevy.md).
// Pure, no imports (scripts/verify-hevy-notes-pictures.cjs runs it and compares its rule with the Hevy functions'
// and the database's).
//
// An address never sits in a table the browser can read (the lead's decision for workout pictures, 22.12.2026, by
// the owner's rule "Security > Feature"): the assistant's read query has the browser's own database rights, and a
// picture can show the owner's body. The app gets addresses from the hevy-api function, one workout at a time. A
// picture address comes from an outside service and ends up in an <img src>, so it is input every time it
// is read: the functions check it where it enters and again on its way out, the database's check refuses anything
// else, and this is the last check, right before it is drawn. The three say the same thing.

/** The one host Hevy's spec shows its pictures on (docs/integrations/hevy.md). */
export const HEVY_PICTURE_HOST = 'd2l9nsnmtah87f.cloudfront.net'
const HEVY_PICTURE_PATH = /^\/[A-Za-z0-9._~%/+=&?-]+$/
const HEVY_PICTURE_URL_MAX = 2048

/** The address when it is https on Hevy's own picture host and nothing else; null otherwise. It is taken apart,
 *  each part is tested, and it is built again from the parts: only a text equal to the one built here passes. */
export function hevyPictureUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > HEVY_PICTURE_URL_MAX) return null
  let u: URL
  try { u = new URL(v) } catch { return null }
  if (u.protocol !== 'https:' || u.hostname !== HEVY_PICTURE_HOST || u.port !== '' || u.username !== '' || u.password !== '' || u.hash !== '') return null
  const rest = `${u.pathname}${u.search}`
  if (!HEVY_PICTURE_PATH.test(rest)) return null
  const built = `https://${HEVY_PICTURE_HOST}${rest}`
  return built === v ? built : null
}

export interface WorkoutPicture {
  url: string
  /** A video shows its still; it plays in the Hevy app. */
  video: boolean
}

/** The most pictures drawn for one workout (the stored list holds at most 10; Hevy allows 3). */
export const WORKOUT_PICTURES_MAX = 10

export type WorkoutPictureKind = 'image' | 'video'

/** `hevy_workouts.media_kinds` as the session popup reads it: how many frames to draw and which are video stills,
 *  before any address is asked for. Anything that is not a list of the two kinds draws no frame. */
export function workoutPictureKinds(kinds: unknown): WorkoutPictureKind[] {
  if (!Array.isArray(kinds)) return []
  const out: WorkoutPictureKind[] = []
  for (const k of kinds) {
    if (k !== 'image' && k !== 'video') return []
    out.push(k)
    if (out.length >= WORKOUT_PICTURES_MAX) break
  }
  return out
}

/** hevy-api's `workout_pictures` answer as the session popup draws it: the entries that are what 243 stores, in
 *  order. Anything else — another shape, an address that is not on Hevy's picture host — is left out. */
export function workoutPictures(media: unknown): WorkoutPicture[] {
  if (!Array.isArray(media)) return []
  const out: WorkoutPicture[] = []
  for (const m of media) {
    if (!m || typeof m !== 'object') continue
    const { type, picture_url } = m as { type?: unknown; picture_url?: unknown }
    const url = hevyPictureUrl(picture_url)
    if ((type !== 'image' && type !== 'video') || !url || out.some(p => p.url === url)) continue
    out.push({ url, video: type === 'video' })
    if (out.length >= WORKOUT_PICTURES_MAX) break
  }
  return out
}
