import { useState } from 'react'
import { ImageOff } from 'lucide-react'
import { steamHeaderOf, type TgGame } from '../testGameModel'

/** A game without box art: Steam's wide banner whole in the box, else a quiet mark. `band`: the box has a band along its bottom. */
export function NoCover({ game, band }: { game: TgGame; band?: boolean }) {
  const banner = steamHeaderOf(game)
  const [broken, setBroken] = useState(false)
  const above = band ? 'pb-6' : ''
  if (banner && !broken) return <img src={banner} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className={`absolute inset-0 h-full w-full object-contain ${above}`} />
  return <span className={`absolute inset-0 grid place-items-center text-fg-faint ${above}`}><ImageOff aria-hidden className="h-6 w-6" strokeWidth={1.6} /></span>
}
