import type { ReactNode } from 'react'
import { Truncate } from '../../../../shared/ui/Truncate'

/**
 * One navigation row. 31px on a mouse — the design's rhythm, which keeps the
 * sections and a good run of platforms on a 680px-tall laptop — while
 * testGame.css keeps touch at 44px. `!` because testGame.css loads after the
 * Tailwind utilities, so a plain utility would lose to `.tg-nav-item`.
 *
 * `iconOnly` is the folded panel's rail: a 44px square with the label as its
 * accessible name and tooltip, and the count as a small badge on the icon.
 */
export function TgSidebarItem({
  icon, label, count, badge, accentCount = false, active, onClick, title, pressed, iconOnly = false,
}: {
  icon: ReactNode
  label: string
  count?: number
  /** A badge that is not a count (Scrape's Fix all run: "86/214"), with what it means for the tooltip and the accessible name. */
  badge?: { text: string; label: string }
  /** The queue badge: tinted like the active row's badge to read as "waiting for you". */
  accentCount?: boolean
  active: boolean
  onClick: () => void
  title?: string
  /** Toggle rows (platforms) report aria-pressed; section rows aria-current. */
  pressed?: boolean
  iconOnly?: boolean
}) {
  const aria = {
    'aria-current': pressed === undefined && active ? 'page' as const : undefined,
    'aria-pressed': pressed,
  }
  if (iconOnly) {
    const tip = badge ? `${label} · ${badge.label}` : count != null ? `${label} · ${count.toLocaleString('en-GB')}` : label
    return (
      <button
        type="button"
        onClick={onClick}
        title={title ?? tip}
        aria-label={tip}
        {...aria}
        className={`tg-nav-item relative mx-auto !h-11 !w-11 !justify-center !p-0 ${active ? 'is-active' : ''}`}
      >
        {icon}
        {count != null && (
          <span
            aria-hidden
            className={`absolute right-0.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[9.5px] font-semibold leading-none tabular-nums ${
              accentCount || active
                ? 'bg-[var(--tg-accent)] text-[var(--tg-on-accent)]'
                : 'bg-[var(--tg-panel-2)] text-[var(--tg-muted)] ring-1 ring-[var(--tg-border)]'
            }`}
          >
            {count > 99 ? '99+' : count}
          </span>
        )}
        {badge && (
          <span aria-hidden className="absolute -right-0.5 top-0 grid h-4 place-items-center rounded-full bg-[var(--tg-accent)] px-1 text-[9px] font-semibold leading-none tabular-nums text-[var(--tg-on-accent)]">
            {badge.text}
          </span>
        )}
      </button>
    )
  }
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? (badge ? `${label} · ${badge.label}` : undefined)}
      aria-label={badge ? `${label} · ${badge.label}` : undefined}
      {...aria}
      className={`tg-nav-item !gap-3.5 !pl-3 !pr-2 [@media(pointer:fine)]:!min-h-[31px] ${active ? 'is-active' : ''}`}
    >
      {icon}
      {/* A cut label's tooltip is the row's own title (the full platform name). */}
      <Truncate className="flex-1" fullText={title}>{label}</Truncate>
      {count != null && (
        <span
          className={`tg-count ${accentCount ? '!bg-[var(--tg-nav-active-count-bg)] !text-[var(--tg-nav-active-text)]' : ''}`}
        >
          {count.toLocaleString('en-GB')}
        </span>
      )}
      {badge && <span aria-hidden className="tg-count !bg-[var(--tg-nav-active-count-bg)] !text-[var(--tg-nav-active-text)]">{badge.text}</span>}
    </button>
  )
}
