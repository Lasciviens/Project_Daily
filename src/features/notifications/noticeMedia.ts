// A film or TV notice opens on its own row in the notification center (owner, 21.12.2026: "Also notifications like xxx
// is not streaming in norway it says; where? is it on cinema? anyhting new on cinema? those should show more info when
// clicked (takes me to notification center) and in notification center it self."): which kinds do (the registry's
// NOTICE_MEDIA_KINDS, the one list noticeRoute reads too), and the notice a push landed on kept in the list while the
// owner is there. Pure (it reads only the registry, itself import-free), so scripts/verify-notice-media-panel.cjs runs it
// as it is.
import { NOTICE_MEDIA_KINDS, type NoticeKind } from './notificationKinds'

export { NOTICE_MEDIA_KINDS }

export const isMediaNotice = (k: unknown): boolean => typeof k === 'string' && NOTICE_MEDIA_KINDS.has(k as NoticeKind)

interface Row { id: string; created_at: string }

/** The rows with the notice a push landed on (kept while the owner is in the list, also once it is read or when it is
 *  older than the loaded pages): in its place by time, newest first, never twice. */
export function withFocused<T extends Row>(rows: readonly T[], focused: T | null | undefined): T[] {
  if (!focused || rows.some(r => r.id === focused.id)) return [...rows]
  const t = Date.parse(focused.created_at)
  const at = rows.findIndex(r => { const rt = Date.parse(r.created_at); return rt < t || (rt === t && r.id < focused.id) })
  return at < 0 ? [...rows, focused] : [...rows.slice(0, at), focused, ...rows.slice(at)]
}
