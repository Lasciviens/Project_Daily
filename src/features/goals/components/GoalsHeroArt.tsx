import { HERO } from '../../../shared/ui'

// Goals' header art (THEME.md §6.5): a hill path of steps up to a flag, and a target with an arrow in its middle; a
// quiet dotted trail on the faded left.

const A = HERO.accent
const M = HERO.muted
const H = HERO.hole

export function GoalsHeroArt() {
  return (
    <>
      {/* The trail, fading out */}
      <path d="M20 118 C80 110 110 84 168 92 S240 112 292 98" fill="none" className={HERO.mutedLine} strokeWidth="4" strokeDasharray="1 11" strokeLinecap="round" />
      <circle cx="96" cy="60" r="4" className={M} />
      <circle cx="214" cy="42" r="5" className={M} opacity="0.7" />

      {/* Steps up to the flag */}
      <rect x="300" y="108" width="30" height="20" rx="3" className={M} />
      <rect x="334" y="92" width="30" height="36" rx="3" className={M} />
      <rect x="368" y="76" width="30" height="52" rx="3" className={A} />
      <rect x="402" y="60" width="30" height="68" rx="3" className={A} />
      <rect x="415" y="10" width="4" height="50" rx="2" className={M} />
      <path d="M419 12 L450 21 L419 32 Z" className={A} />

      {/* The target */}
      <circle cx="544" cy="72" r="50" className={M} />
      <circle cx="544" cy="72" r="38" className={H} opacity="0.75" />
      <circle cx="544" cy="72" r="27" className={A} />
      <circle cx="544" cy="72" r="14" className={H} opacity="0.8" />
      <circle cx="544" cy="72" r="5" className={A} />
      <path d="M544 72 L604 24" className={HERO.accentLine} strokeWidth="4" strokeLinecap="round" fill="none" />
      <path d="M600 14 L604 26 L618 28 L608 36 L594 34 L592 20 Z" className={A} />

      {/* Ground */}
      <rect x="230" y="126" width="410" height="5" rx="2.5" className={M} />
    </>
  )
}
