import { useReducer, useState } from 'react'
import { KeepRoom, cx } from '../../../shared/ui'
import { useWeatherExtras } from '../hooks/useWeatherExtras'
import { AlertRoom, WeatherAlerts } from './WeatherAlerts'
import { WeatherPopup } from './WeatherWidget'

/**
 * Where Home's weather warning goes: one line above the board, as wide as the board (`maxWidthRem`; a phone's stack
 * has its own cap), so every card under it keeps its place in its row. The warnings are read after Home has drawn,
 * so the banner arrives late; it keeps the room it took the last time this device had an answer (THEME §5: none on
 * most days, the banner's on a day that had one), so on the next visit nothing under it moves when it lands.
 * No warning, no banner — and no gap. A tap opens the weather popup, the tile's own, with every warning in full.
 */
export function WeatherAlertSlot({ maxWidthRem }: { maxWidthRem: number | null }) {
  const { alerts, pending } = useWeatherExtras()
  const [open, setOpen] = useState(false)
  // The banner's own code lands after its data (and a phone's banner is two lines): a render here when it is on
  // screen lets KeepRoom measure the real banner, not its loading copy.
  const [, measure] = useReducer((n: number) => n + 1, 0)
  return (
    <div className={cx(maxWidthRem == null && 'max-w-[48rem]')} style={maxWidthRem == null ? undefined : { maxWidth: `${maxWidthRem}rem` }}>
      {/* The gap under it is the board's own between cards; it goes with the banner (KeepRoom hides an empty box). */}
      <KeepRoom ids="home:weather-alert" loading={pending} first="none" remember={alerts !== undefined} skeleton={<AlertRoom />} className="mb-3 sm:mb-4">
        <WeatherAlerts onOpen={() => setOpen(true)} onShown={measure} />
      </KeepRoom>
      <WeatherPopup open={open} onClose={() => setOpen(false)} />
    </div>
  )
}
