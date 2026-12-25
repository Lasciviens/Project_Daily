import { useState } from 'react'
import { ImageOff, WandSparkles } from 'lucide-react'
import { steamHeaderOf, type TgGame } from '../testGameModel'

/** A game without box art: Steam's wide banner whole in the box, else a quiet mark. `band`: the box has a band along its bottom. `unscraped`: nothing was looked up for it yet, and the box says so. */
export function NoCover({ game, band, unscraped }: { game: TgGame; band?: boolean; unscraped?: boolean }) {
  const banner = steamHeaderOf(game)
  const [broken, setBroken] = useState(false)
  const above = band ? 'pb-6' : ''
  if (banner && !broken) return <img src={banner} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className={`absolute inset-0 h-full w-full object-contain ${above}`} />
  if (unscraped) {
    return (
      <span className={`absolute inset-0 flex flex-col items-center justify-center gap-1 text-fg-muted ${above}`}>
        <WandSparkles aria-hidden className="h-5 w-5 text-fg-faint" strokeWidth={1.6} /><span className="text-micro font-medium">Not scraped</span>
      </span>
    )
  }
  return <span className={`absolute inset-0 grid place-items-center text-fg-faint ${above}`}><ImageOff aria-hidden className="h-6 w-6" strokeWidth={1.6} /></span>
}
