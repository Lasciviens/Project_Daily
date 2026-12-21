import { useCallback, useState } from 'react'
import { isNoticeGroup, type NoticeGroup } from '../notificationKinds'

/** Which of the center's types are collapsed on the Notifications page, remembered on this device for both tabs (a lead
 *  decision, 21.12.2026); a type not named here is expanded, so a new type starts expanded. Cleared at sign-out
 *  (security/accountState.ts keeps the name as text, so the shell never loads this file). */
export const COLLAPSED_NOTICE_GROUPS_KEY = 'lasci.notifications.collapsed'

function read(): Set<NoticeGroup> {
  try {
    // Device storage is input: only the type codes this build knows are read back.
    const raw: unknown = JSON.parse(localStorage.getItem(COLLAPSED_NOTICE_GROUPS_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter(isNoticeGroup) : [])
  } catch { return new Set() }
}

export function useCollapsedNoticeGroups(): { collapsed: ReadonlySet<NoticeGroup>; toggle: (group: NoticeGroup) => void } {
  const [collapsed, setCollapsed] = useState<ReadonlySet<NoticeGroup>>(read)
  const toggle = useCallback((group: NoticeGroup) => {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(group)) next.delete(group); else next.add(group)
      try { localStorage.setItem(COLLAPSED_NOTICE_GROUPS_KEY, JSON.stringify([...next])) } catch { /* storage unavailable: kept for this visit */ }
      return next
    })
  }, [])
  return { collapsed, toggle }
}
