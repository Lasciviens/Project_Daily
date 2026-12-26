import { Skeleton, SkeletonText } from '../../../shared/ui'

/** The list while it loads: its cards in grey. */
export function ProviderGridSkeleton({ what, className, shape }: { /** "your Steam games" */ what: string; /** The list's own grid. */ className: string; /** The picture's shape. */ shape: string }) {
  return (
    <div role="status" aria-label={`Loading ${what}`} className={className}>
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} aria-hidden className="card overflow-hidden">
          <Skeleton rounded="rounded-none" className={shape} />
          <SkeletonText lines={2} className="p-2" />
        </div>
      ))}
    </div>
  )
}

/** Achievements or trophies while they load, as their rows. */
export function AwardRowsSkeleton({ what }: { what: string }) {
  return (
    <div role="status" aria-label={`Loading ${what}`} className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
      {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} rounded="rounded-row" className="h-14 w-full" />)}
    </div>
  )
}
