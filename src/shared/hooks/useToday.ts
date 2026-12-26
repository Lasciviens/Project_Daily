import { useState, useSyncExternalStore } from 'react'
import { todayStr } from '../utils/dateUtils'

// One watch over the date for the whole app: when it comes back to the screen, on focus and every minute.
const told = new Set<() => void>()
let day = ''
let timer: ReturnType<typeof setInterval> | undefined
function check() {
  const now = todayStr()
  if (now === day) return
  day = now
  told.forEach(tell => tell())
}
function subscribe(tell: () => void): () => void {
  if (told.size === 0) {
    day = todayStr()
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    timer = setInterval(check, 60_000)
  }
  told.add(tell)
  return () => {
    told.delete(tell)
    if (told.size > 0) return
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('focus', check)
    clearInterval(timer)
  }
}

/** Today's local date (YYYY-MM-DD), kept current while the app stays open: an installed app left open overnight wakes up on
 *  the next day. A component or hook that draws with today reads it here, never `todayStr()` in its body or in a `useMemo`:
 *  nothing draws a page again at midnight, and a memo without the day in its list keeps the old answer even then. */
export function useTodayStr(): string {
  return useSyncExternalStore(subscribe, todayStr)
}

/** A page's viewed day that was today moves on with the date (the app
 *  resumed the next morning: water and food log to the new day, not
 *  yesterday's). A day picked on purpose stays. Call during render, from the
 *  component that owns `day`. */
export function useFollowToday(day: string, setDay: (day: string) => void): void {
  const today = useTodayStr()
  const [seen, setSeen] = useState(today)
  if (today !== seen) {
    setSeen(today)
    if (day === seen) setDay(today)
  }
}
