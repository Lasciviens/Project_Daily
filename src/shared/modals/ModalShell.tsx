import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react'
import { X } from 'lucide-react'
import { useHistoryDismiss } from '../hooks/useHistoryDismiss'
import { useOnline } from '../hooks/useOnline'
import { useSheetDrag } from '../hooks/useSheetDrag'
import { useModalDepth } from './ModalLayer'
import { usePopupTrail } from './popupTrail'
import { isSubmitKey, pressedIn } from './submitKey'
import { usePopupGrow } from './popupGrow'
import { cx } from '../ui/cx'
import { useOneTap } from '../ui/oneTap'
import { Truncate } from '../ui/Truncate'

export type ModalSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl'

const SIZE: Record<ModalSize, string> = {
  xs: 'sm:max-w-sm',     // confirms
  sm: 'sm:max-w-md',     // short forms
  md: 'sm:max-w-lg',     // default editor
  lg: 'sm:max-w-2xl',    // two-column editors
  xl: 'sm:max-w-4xl',    // rich detail views
}

export interface ModalShellProps {
  /** Controlled callers pass it; host-rendered modals omit it (always open). */
  open?: boolean
  /** May ask first: a promise resolving `false` means it stayed open (Back's entry then goes back on top). */
  onClose: () => void | Promise<boolean>
  /** A form's save: Enter in a one-line field and Ctrl/Cmd+Enter anywhere call it (submitKey.ts). A field where Enter does
   *  something of its own (it adds a line) stands in a `data-own-enter` box. */
  onSubmit?: () => void
  /** Renders the standard sticky header with a 44px close button. */
  title?: ReactNode
  subtitle?: ReactNode
  /** The whole title and subtitle, wrapped onto as many lines as they need — never cut (a record: a long product name). */
  wrapTitle?: boolean
  /** Extra header controls, left of the close button. */
  headerActions?: ReactNode
  /** Replaces the header (artwork, a photo). The close button floats over it. */
  hero?: ReactNode
  /** The hero's picture reaches the sheet's top edge on a phone: the drag handle and the × lie over it, white on the scrim, and the whole hero drags. */
  heroToEdge?: boolean
  /** Sticky footer (actions); safe-area padded on phones. */
  footer?: ReactNode
  size?: ModalSize
  /** Phones: bottom sheet (default) or a full-screen page. */
  mobile?: 'sheet' | 'fullscreen'
  /** False while saving: backdrop, Esc, Back and drag are ignored. */
  dismissible?: boolean
  /** Stacking layer. Confirms sit above every other modal. */
  layer?: 'modal' | 'confirm'
  /** Extra class names on the scrolling body (padding etc.). Default `p-4 sm:p-5` (`compact`: tighter). */
  bodyClassName?: string
  /** A lighter chrome for a form sheet (the Add sheet, THEME §8): a smaller
   *  title with no hairline under it, a smaller close button, tighter padding. */
  compact?: boolean
  panelClassName?: string
  /** Accessible name when there is no `title` (e.g. the command palette). */
  ariaLabel?: string
  children: ReactNode
}

/**
 * The one popup chrome (THEME.md §8): bottom sheet with a drag handle on
 * phones, centered dialog from `sm:` up. Back closes only the top modal;
 * a nested modal always stacks above the one that opened it.
 */
export function ModalShell({
  open: openProp, onClose, onSubmit, title, subtitle, wrapTitle, headerActions, hero, heroToEdge, footer,
  size = 'md', mobile = 'sheet', dismissible: canDismiss = true, layer = 'modal',
  bodyClassName, panelClassName, ariaLabel, compact = false, children,
}: ModalShellProps) {
  const open = openProp ?? true
  const depth = useModalDepth()
  // A save under way holds the popup, but not one that waits for a connection: it goes out by itself later, wherever the owner is.
  const online = useOnline(), dismissible = canDismiss || !online
  const close = () => (dismissible ? onClose() : undefined)
  useHistoryDismiss(open, close, dismissible)
  const rootEl = useRef<HTMLElement | null>(null)
  const panelEl = useRef<HTMLElement | null>(null)
  // Opened from a card or cover, a host-rendered popup grows out of it instead of sliding in (popupGrow.ts).
  const grow = usePopupGrow(openProp === undefined, rootEl, panelEl)
  const closeByDrag = () => { grow.dragged(); return close() }
  const { setPanelEl, setBodyEl, backdropRef, handleProps } = useSheetDrag(open && mobile === 'sheet' && dismissible, closeByDrag)
  usePopupTrail(open, panelEl)
  // A field marked `data-autofocus` takes the cursor. With a mouse the dialog does that itself; on a touch screen Headless UI
  // puts the focus on the dialog instead, so it is asked for once the dialog has placed it.
  useEffect(() => {
    if (!open) return
    const id = window.setTimeout(() => {
      const panel = panelEl.current, at = document.activeElement
      // Already typing in the popup: the cursor stays where it is.
      if (at && panel?.contains(at) && at.matches('input, textarea, select')) return
      panel?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
    }, 0)
    return () => window.clearTimeout(id)
  }, [open])
  const counts = useOneTap()
  const setPanel = useCallback((el: HTMLElement | null) => { panelEl.current = el; setPanelEl(el) }, [setPanelEl])
  const z: CSSProperties = { zIndex: layer === 'confirm' ? 'var(--z-confirm)' as unknown as number : `calc(var(--z-modal) + ${depth * 10})` as unknown as number }
  const full = mobile === 'fullscreen'

  const closeBtn = (
    <button type="button" onClick={() => { void close() }} aria-label="Close" className={cx('icon-btn-bordered shrink-0 text-fg-2', compact ? '-mr-1 h-9 w-9' : '-mr-1 h-10 w-10')}>
      <X className={compact ? 'h-4 w-4' : 'h-[18px] w-[18px]'} aria-hidden />
    </button>
  )

  return (
    <Dialog ref={rootEl} open={open} onClose={() => { void close() }} className="relative" style={z} aria-label={title == null ? ariaLabel : undefined}>
      <DialogBackdrop
        ref={backdropRef}
        transition={!grow.grows}
        className="fixed inset-0 bg-scrim/55 transition duration-200 data-[closed]:opacity-0 dark:bg-scrim/75"
      />
      <div className={cx('fixed inset-0 flex justify-center', full ? 'items-stretch sm:items-center sm:p-4' : 'items-end sm:items-center sm:p-4')}>
        <DialogPanel
          ref={setPanel}
          transition={!grow.grows}
          // `canDismiss`: a save under way, also one that waits for a connection, is not sent a second time.
          onKeyDown={onSubmit && canDismiss ? e => {
            const el = e.target as Element
            // React bubbles a key from a popup opened over this one: only what is drawn in this panel counts.
            if (!e.currentTarget.contains(el) || !isSubmitKey({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat, defaultPrevented: e.defaultPrevented, isComposing: e.nativeEvent.isComposing }, pressedIn(el))) return
            e.preventDefault()
            if (counts()) onSubmit()
          } : undefined}
          className={cx(
            'panel-pane relative flex w-full flex-col overflow-hidden',
            'transition duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)] data-[closed]:translate-y-full',
            'sm:rounded-card sm:duration-200 sm:data-[closed]:translate-y-2 sm:data-[closed]:scale-[0.98] sm:data-[closed]:opacity-0',
            full ? 'h-full max-h-none sm:h-auto sm:max-h-[88dvh]' : 'max-h-[92dvh] rounded-t-sheet sm:max-h-[88dvh]',
            SIZE[size], panelClassName,
          )}
        >
          {!full && (
            <div {...handleProps} className={cx('flex shrink-0 justify-center pb-1 pt-2 sm:hidden', heroToEdge && 'pointer-events-none absolute inset-x-0 top-0 z-10')}>
              <span className={cx('h-[5px] w-9 rounded-full', heroToEdge ? 'bg-white/70' : 'bg-line-strong')} />
            </div>
          )}

          {hero != null ? (
            <div {...(heroToEdge && !full ? handleProps : {})} className="relative shrink-0">
              {hero}
              <div className={cx('absolute right-3 top-2', heroToEdge ? 'rounded-full bg-scrim/55 [&>button]:mr-0 [&>button]:rounded-full [&>button]:!text-white [&>button]:hover:!bg-white/15' : 'rounded-full bg-surface/90 [&>button]:mr-0')}>{closeBtn}</div>
            </div>
          ) : title != null && (
            <header
              {...(full ? {} : handleProps)}
              className={cx(
                'flex shrink-0 gap-3 px-4 sm:px-5', wrapTitle ? 'items-start' : 'items-center',
                compact ? 'pb-1 sm:pt-3' : 'py-2.5',
                full && (compact ? 'pt-[calc(0.25rem+env(safe-area-inset-top))]' : 'pt-[calc(0.625rem+env(safe-area-inset-top))] sm:pt-2.5'),
              )}
            >
              <div className="min-w-0 flex-1">
                {/* User data (a recipe, a game): cut at the box, the rest on tap / hover. */}
                <DialogTitle className={cx('min-w-0 font-semibold text-fg', compact ? 'text-lead' : 'text-title', wrapTitle && 'break-words')}>{wrapTitle ? title : <Truncate>{title}</Truncate>}</DialogTitle>
                {subtitle != null && (wrapTitle ? <p className="break-words text-meta text-fg-muted">{subtitle}</p> : <Truncate as="p" className="text-meta text-fg-muted">{subtitle}</Truncate>)}
              </div>
              {headerActions}
              {closeBtn}
            </header>
          )}

          <div ref={setBodyEl} className={cx('scroll-y min-h-0 flex-1 overflow-y-auto', bodyClassName ?? (compact ? 'px-4 pb-4 pt-1.5 sm:px-5' : 'p-4 sm:p-5'))}>{children}</div>

          {footer != null && (
            <footer className={cx(
              'shrink-0 px-4 sm:px-5',
              compact ? 'pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] sm:pb-2.5' : 'pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3',
            )}>
              {footer}
            </footer>
          )}
        </DialogPanel>
      </div>
    </Dialog>
  )
}
