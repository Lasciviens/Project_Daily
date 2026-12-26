import { useEffect, useState } from 'react'

/** Local clock as fractional hours, re-read every minute and whenever the app comes back into view. */
export function useHourNow(): number {
  const read = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60 }
  const [hour, setHour] = useState(read)
  useEffect(() => {
    const update = () => setHour(read())
    const id = setInterval(update, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') update() }
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return hour
}
