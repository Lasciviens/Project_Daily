import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { ImageOff, RotateCcw, Search, WandSparkles } from 'lucide-react'
import type { MatchBasis, SsCandidate, SsMediaEntry } from '../../../scraper/ssTypes'
import { SsImage } from '../../../scraper/SsImage'
import { refOf, ssMediaUrl } from '../../../scraper/ssApi'
import { pickMediaEntry } from '../../../scraper/ssRules'
import { mediaInfo } from '../../../scraper/ssMediaCatalog'
import { EXACT_BASES } from '../../../scraper/ssPlan'
import { EmptyState, Switch, TonePill, cx } from '../../../../../shared/ui'
import type { Tone } from '../../../../../shared/ui/Tone'
import { BASIS_LABEL } from './tgScrapeModel'

// Small building blocks shared by the Scrape screens' pieces (Stats and IGDB use the card and the segmented choice too).

export function TgScrapeCard({ title, aside, children, className }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('card p-3 sm:p-4', className)}>
      {(title || aside) && (
        <div className="mb-2.5 flex min-h-[28px] flex-wrap items-center justify-between gap-x-3 gap-y-1">
          {title && <h2 className="text-lead font-semibold text-fg">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  )
}

/** One choice of a few, drawn as the app's segmented control: a radio group (one Tab stop, the arrows move and select). */
export function TgSegmented<T extends string>({ value, options, onChange, label, size = 'md' }: {
  value: T
  options: { value: T; label: string; disabled?: boolean; hint?: string }[]
  onChange: (v: T) => void
  label: string
  size?: 'sm' | 'md'
}) {
  const group = useRef<HTMLDivElement>(null)
  // A radio group is one Tab stop; the arrows (and Home/End) move and select,
  // skipping disabled options, as the radio pattern promises.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const enabled = options.filter(o => !o.disabled)
    if (!enabled.length) return
    const at = enabled.findIndex(o => o.value === value)
    let next: number
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (at + 1) % enabled.length
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (at - 1 + enabled.length) % enabled.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = enabled.length - 1
    else return
    e.preventDefault()
    const v = enabled[next].value
    onChange(v)
    group.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(v)}"]`)?.focus()
  }
  const focusable = options.some(o => o.value === value && !o.disabled) ? value : options.find(o => !o.disabled)?.value
  return (
    // Never squeezed by its neighbours (shrink-0), but never wider than its
    // box either (max-w-full): only a genuinely narrow box cuts a label.
    <div ref={group} role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className="seg seg-fit max-w-full shrink-0 auto-cols-auto self-start justify-self-start">
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          data-value={o.value}
          tabIndex={o.value === focusable ? 0 : -1}
          disabled={o.disabled}
          title={o.hint}
          onClick={() => onChange(o.value)}
          className={cx('seg-btn min-w-0 disabled:cursor-not-allowed disabled:opacity-40', size === 'sm' ? 'text-meta' : '!px-3')}
        >
          {/* Cut here, not on the button: the pill slides and lifts past the button's edge. */}
          <span className="block truncate">{o.label}</span>
        </button>
      ))}
    </div>
  )
}

/** A setting's line: its words (the whole line is the target) and the app's switch. */
export function TgSwitch({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-body font-medium text-fg">{label}</span>
        {hint && <span className="block text-meta text-fg-muted">{hint}</span>}
      </span>
      <Switch on={on} onChange={onChange} label={label} />
    </label>
  )
}

const basisTone = (b: MatchBasis): Tone => (EXACT_BASES.includes(b) ? 'success' : b === 'previous' ? 'info' : 'neutral')

/** How a result was found: ROM identity reads green (strong), a name or a
 *  filename guess grey (weak), the previous match blue. */
export function TgBasisBadges({ basis }: { basis: MatchBasis[] }) {
  return <>{basis.map(b => <TonePill key={b} tone={basisTone(b)}>{BASIS_LABEL[b]}</TonePill>)}</>
}

/** A neutral chip (a console, a year); green when it is your game's own system. */
export function TgChip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' }) {
  return tone === 'good' ? <TonePill tone="success">{children}</TonePill> : <span className="chip">{children}</span>
}

/** Hack, beta, prototype, not-a-game: the markers that expose a wrong match. */
export function TgFlagChips({ flags }: { flags: string[] }) {
  return <>{flags.map(f => <TonePill key={f} tone={f === 'best dump' ? 'success' : 'danger'}>{f}</TonePill>)}</>
}

/** One file of a candidate through the proxy, with a drawn placeholder. */
export function TgSsMedia({ candidate, entry, width, className = '', imgClassName = 'h-full w-full object-contain', alt = '' }: {
  candidate: Pick<SsCandidate, 'jeu_id' | 'system' | 'media_sig' | 'media_exp'>
  entry: SsMediaEntry | null
  width: number
  className?: string
  imgClassName?: string
  alt?: string
}) {
  const src = entry ? ssMediaUrl(refOf(candidate), entry, { width, format: mediaInfo(entry.type).alpha ? 'png' : 'jpg' }) : null
  return (
    <SsImage
      src={src}
      proxied
      alt={alt}
      className={className}
      imgClassName={imgClassName}
      fallback={(state, retry) => state === 'loading'
        // Waiting in the queue (3 at a time) is not "no image".
        ? <span aria-label="Loading" className="skeleton absolute inset-0 !rounded-[inherit]" />
        : state === 'missing'
          ? (
            <span title="ScreenScraper has no such file" className="absolute inset-0 grid place-items-center rounded-[inherit] bg-surface-2 text-fg-faint">
              <ImageOff className="h-5 w-5" strokeWidth={1.6} aria-hidden />
            </span>
          )
          : (
            // Their servers were busy: tap to try again (a span — the tile may itself be a button).
            <span
              role="button" tabIndex={0} aria-label="Could not load — try again"
              onClick={e => { e.stopPropagation(); e.preventDefault(); retry() }}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); retry() } }}
              className="absolute inset-0 grid cursor-pointer place-items-center rounded-[inherit] bg-surface-2 text-fg-muted"
            >
              <RotateCcw className="h-5 w-5" strokeWidth={1.8} aria-hidden />
            </span>
          )}
    />
  )
}

/** A candidate's box front (else 3D box, else screenshot) as a small cover. */
export function TgCandidateCover({ candidate, regions, width = 200, className = '' }: {
  candidate: SsCandidate
  regions: string[]
  width?: number
  className?: string
}) {
  const entry = pickMediaEntry(candidate.media, 'box-2D', regions)
    ?? pickMediaEntry(candidate.media, 'box-3D', regions)
    ?? pickMediaEntry(candidate.media, 'ss', regions)
  return <TgSsMedia candidate={candidate} entry={entry} width={width} className={className} alt={`${candidate.values.title ?? 'Game'} cover`} />
}

export function TgScrapeEmpty({ hasTarget, hasResults }: { hasTarget: boolean; hasResults: boolean }) {
  const text = !hasTarget
    ? 'Pick a game on the left, then search. You can search without one too — you can look, just not save.'
    : hasResults ? 'Open a result to compare it with your game and choose what to save.'
    : 'Search by name, by ROM file or hash, or by ScreenScraper id.'
  return <EmptyState className="card min-h-[260px]" icon={hasResults ? <Search /> : <WandSparkles />} title={hasResults ? 'Pick a result' : 'Nothing searched yet'} description={text} />
}
