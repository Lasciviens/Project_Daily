import { posterUrl } from '../../../integrations/tmdb/client'
import { initialsOf } from '../people'

/** Somebody's round picture, or their initials. `className` is its size. */
export function PersonFace({ path, name, className = 'h-12 w-12 text-meta' }: { path: string | null | undefined; name: string; className?: string }) {
  return path
    ? <img src={posterUrl(path, 'w185')} alt="" loading="lazy" decoding="async" className={`shrink-0 rounded-full bg-surface-2 object-cover ${className}`} />
    : <span aria-hidden className={`grid shrink-0 place-items-center rounded-full bg-surface-2 font-semibold text-fg-muted ring-1 ring-inset ring-line ${className}`}>{initialsOf(name)}</span>
}
