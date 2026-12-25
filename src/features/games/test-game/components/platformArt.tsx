import type { PlatformFamily } from '../testGameModel'
import { PLATFORM_GLYPHS } from './platformArtData'

/** A recognisable glyph per platform family, drawn in currentColor. */
export function PlatformIcon({ family, className }: { family: PlatformFamily; className?: string }) {
  const parts = PLATFORM_GLYPHS[family] ?? PLATFORM_GLYPHS.other
  return (
    <svg
      viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={2.2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}
    >
      {parts.map((p, i) => {
        if ('f' in p) {
          const k = p.s ?? 1
          const shift = Math.round((12 - 12 * k) * 1000) / 1000
          return (
            <path
              key={i} d={p.f} fill="currentColor" stroke="none"
              transform={k === 1 ? undefined : `matrix(${k} 0 0 ${k} ${shift} ${shift})`}
            />
          )
        }
        if ('d' in p) return <path key={i} d={p.d} />
        if ('c' in p) return <circle key={i} cx={p.c[0]} cy={p.c[1]} r={p.c[2]} />
        const [x, y, width, height, rx] = p.r
        return <rect key={i} x={x} y={y} width={width} height={height} rx={rx} />
      })}
    </svg>
  )
}
