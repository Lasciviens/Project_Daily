import { HERO } from '../../../shared/ui'

// Important dates' header art (THEME.md §6.5): a cake with its candles, a wrapped gift and a calendar leaf with its day
// marked; a string of bunting comes in from the faded left.

const A = HERO.accent
const M = HERO.muted
const H = HERO.hole

export function DatesHeroArt() {
  return (
    <>
      {/* Bunting, fading out */}
      <path d="M20 26 Q150 72 300 34" fill="none" className={HERO.mutedLine} strokeWidth="4" strokeLinecap="round" />
      <path d="M62 40 l22 7 l-16 18 Z" className={M} />
      <path d="M124 51 l22 1 l-12 21 Z" className={A} />
      <path d="M188 51 l22 -3 l-8 22 Z" className={M} />
      <path d="M248 45 l22 -5 l-6 23 Z" className={A} />

      {/* Calendar leaf */}
      <rect x="316" y="44" width="76" height="82" rx="8" className={M} />
      <rect x="316" y="44" width="76" height="20" rx="8" className={A} />
      <rect x="332" y="36" width="6" height="16" rx="3" className={A} />
      <rect x="370" y="36" width="6" height="16" rx="3" className={A} />
      {[0, 1, 2].map(row => [0, 1, 2, 3].map(col => (
        <rect key={`${row}${col}`} x={327 + col * 15} y={74 + row * 16} width="9" height="9" rx="2" className={row === 1 && col === 2 ? A : H} opacity={row === 1 && col === 2 ? 1 : 0.6} />
      )))}

      {/* Cake */}
      <rect x="430" y="84" width="104" height="42" rx="6" className={A} />
      <path d="M430 96 q13 14 26 0 t26 0 t26 0 t26 0 V90 a6 6 0 0 0 -6 -6 H436 a6 6 0 0 0 -6 6 Z" className={H} opacity="0.65" />
      {[452, 482, 512].map(x => (
        <g key={x}>
          <rect x={x - 3} y="60" width="6" height="24" rx="2" className={M} />
          <path d={`M${x} 40 q7 9 0 15 q-7 -6 0 -15 Z`} className={A} />
        </g>
      ))}

      {/* Gift */}
      <rect x="566" y="82" width="54" height="44" rx="4" className={M} />
      <rect x="560" y="72" width="66" height="14" rx="4" className={M} />
      <rect x="588" y="72" width="10" height="54" className={A} />
      <path d="M593 72 C580 48 562 56 574 68 C578 72 586 72 593 72 C600 72 608 72 612 68 C624 56 606 48 593 72 Z" className={A} />

      {/* Table */}
      <rect x="290" y="126" width="350" height="5" rx="2.5" className={M} />
    </>
  )
}
