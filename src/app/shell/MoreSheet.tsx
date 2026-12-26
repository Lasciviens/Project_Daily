import type { ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ChevronRight, Plug, LogOut, Settings } from 'lucide-react'
import { MORE_ENTRIES, isActive } from '../navigation'
import { useNavClick } from './useNavClick'
import { ModalShell } from '../../shared/modals'
import { ThemeSwitch, AccentSwatches, NotificationsControl, DisplaySizeSwitch } from '../../shared/components/SettingsMenu'
import { signOut } from '../../security/supabaseClient'
import { cx } from '../../shared/ui'

/** Grouped as in the iPhone's Settings: white groups on the grey sheet, each row with its icon on a colour of its own. */
const GROUP = 'flex shrink-0 flex-col divide-y divide-line overflow-hidden rounded-card bg-surface dark:border dark:border-line'
const ROW = 'flex min-h-[44px] w-full items-center gap-3 px-3 text-lead font-medium transition-colors duration-100'
const TINT: Record<string, 1 | 2 | 3 | 4 | 5 | 6> = { wishes: 3, shop: 1, health: 4, football: 5, books: 2, games: 2, work: 1, projects: 3 }
const ROW_IDLE = 'text-fg-2 active:bg-surface-hover [@media(hover:hover)]:hover:bg-surface-hover'

/**
 * Phone "More": the destinations without a tab slot (Wishes first), then the
 * settings a phone otherwise can't reach comfortably. Links REPLACE the
 * sheet's own history entry, so one Back from the new page returns to where
 * the sheet was opened.
 */
export function MoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { pathname } = useLocation()
  const onNav = useNavClick()
  const navigate = useNavigate()

  return (
    <ModalShell open={open} onClose={onClose} title="More" size="sm" grouped bodyClassName="flex flex-col gap-4 px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2">
      <nav aria-label="More pages" className={GROUP}>
        {MORE_ENTRIES.map(entry => {
          const active = isActive(entry, pathname)
          const Icon = entry.icon
          return (
            <Link
              key={entry.id}
              to={entry.path}
              aria-current={active ? 'page' : undefined}
              onClick={e => { if (active) onClose(); onNav(entry.path, { active, replace: true })(e) }}
              className={cx(ROW, active ? 'bg-accent-50 font-semibold text-accent-700' : ROW_IDLE)}
            >
              <RowIcon icon={Icon} tint={TINT[entry.id]} />
              <span className="flex-1">{entry.label}</span>
              <ChevronRight className="h-4 w-4 text-fg-faint" aria-hidden />
            </Link>
          )
        })}
      </nav>

      <section aria-label="Settings" className={GROUP}>
        <Setting label="Appearance"><ThemeSwitch /></Setting>
        <Setting label="Accent"><AccentSwatches /></Setting>
        <Setting label="Display size"><DisplaySizeSwitch /></Setting>
      </section>
      <section aria-label="More settings" className={GROUP}>
        <NotificationsControl className={cx(ROW, ROW_IDLE)} tile={icon => <RowIcon icon={icon} tint={4} />} />
        <SheetLink to="/settings" icon={Settings} label="All settings" navigate={navigate} onClose={onClose} />
        <SheetLink to="/settings?tab=subscriptions" icon={Plug} tint={1} label="Subscriptions" navigate={navigate} onClose={onClose} />
      </section>
      <div className={GROUP}>
        <button type="button" onClick={() => signOut()} className={cx(ROW, 'text-danger active:bg-surface-hover [@media(hover:hover)]:hover:bg-surface-hover')}>
          <RowIcon icon={LogOut} tint={4} />
          <span className="flex-1 text-left">Sign out</span>
        </button>
      </div>
    </ModalShell>
  )
}

function RowIcon({ icon: Icon, tint = 6 }: { icon: typeof Plug; tint?: 1 | 2 | 3 | 4 | 5 | 6 }) {
  return <span data-tint={tint} aria-hidden className="tint-tile grid h-7 w-7 shrink-0 place-items-center rounded-[8px]"><Icon className="h-4 w-4" strokeWidth={2} /></span>
}

/** Plain replace-then-close: on /settings itself only the query changes, which would leave the sheet open. */
function SheetLink({ to, icon, tint, label, navigate, onClose }: {
  to: string; icon: typeof Plug; tint?: 1 | 2 | 3 | 4 | 5 | 6; label: string; navigate: ReturnType<typeof useNavigate>; onClose: () => void
}) {
  return (
    <Link
      to={to}
      onClick={e => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        navigate(to, { replace: true })
        onClose()
      }}
      className={cx(ROW, ROW_IDLE)}
    >
      <RowIcon icon={icon} tint={tint} />
      <span className="flex-1">{label}</span>
      <ChevronRight className="h-4 w-4 text-fg-faint" aria-hidden />
    </Link>
  )
}

function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[48px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-1">
      <span className="text-lead font-medium text-fg-2">{label}</span>
      {children}
    </div>
  )
}
