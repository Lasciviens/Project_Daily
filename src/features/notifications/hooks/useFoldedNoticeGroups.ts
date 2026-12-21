import { useCallback, useState } from 'react'
import { isNoticeGroup, type NoticeGroup } from '../notificationKinds'

/** Which of the center's types are folded on the Notifications page, remembered on this device for both tabs (a lead
 *  decision, 21.12.2026); a type not named here is open, so a new type starts open. Cleared at sign-out
 *  (security/accountState.ts keeps the name as text, so the shell never loads this file). */
export const FOLDED_NOTICE_GROUPS_KEY = 'lasci.notifications.folded'

function read(): Set<NoticeGroup> {
  try {
    // Device storage is input: only the type codes this build knows are read back.
    const raw: unknown = JSON.parse(localStorage.getItem(FOLDED_NOTICE_GROUPS_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter(isNoticeGroup) : [])
  } catch { return new Set() }
}

export function useFoldedNoticeGroups(): { folded: ReadonlySet<NoticeGroup>; toggle: (group: NoticeGroup) => void } {
  const [folded, setFolded] = useState<ReadonlySet<NoticeGroup>>(read)
  const toggle = useCallback((group: NoticeGroup) => {
    setFolded(prev => {
      const next = new Set(prev)
      if (next.has(group)) next.delete(group); else next.add(group)
      try { localStorage.setItem(FOLDED_NOTICE_GROUPS_KEY, JSON.stringify([...next])) } catch { /* storage unavailable: kept for this visit */ }
      return next
    })
  }, [])
  return { folded, toggle }
}
