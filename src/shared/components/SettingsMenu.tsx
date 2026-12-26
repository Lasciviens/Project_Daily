import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react'
import { Sun, Moon, Monitor, Check, Bell, BellOff, Plug, Code2, LogOut, UserRound, Settings } from 'lucide-react'
import { useThemeStore, DISPLAY_SCALES, type ThemePreference } from '../../app/store'
import { ACCENTS, type AccentName } from '../theme/accent'
import { signOut } from '../../security/supabaseClient'
import { usePushNotifications } from '../hooks/usePushNotifications'
import { useAuth } from '../hooks/useAuth'
import { cx } from '../ui/cx'
import { Switch } from '../ui/Switch'

// The quick settings live in two places with the same parts: this avatar menu
// (top bar, phone header) and the phone More sheet; the full set is the
// Settings page (/settings). Connect/disconnect lives in Settings →
// Subscriptions; both only link there.

const THEME_OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

/** Light / Dark / System as a 3-icon segmented switch. */
export function ThemeSwitch({ block }: { block?: boolean }) {
  const theme = useThemeStore(s => s.theme)
  const setTheme = useThemeStore(s => s.setTheme)
  return (
    <div
      role="radiogroup"
      aria-label="Appearance"
      className={cx('seg', block && 'w-full')}
    >
      {THEME_OPTIONS.map(({ value, label, icon: Icon }) => {
        const on = theme === value
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={label}
            title={label}
            onClick={() => setTheme(value)}
            className="seg-btn grid min-w-10 place-items-center"
          >
            <Icon className="h-4 w-4" strokeWidth={1.9} aria-hidden />
          </button>
        )
      })}
    </div>
  )
}

/**
 * Display size: the root font size (80–125 %). Everything is rem-based, so a
 * smaller size fits more on screen and lets a page reach its next wider
 * PageBoard layout (the steps are measured in rem).
 */
export function DisplaySizeSwitch({ block }: { block?: boolean }) {
  const scale = useThemeStore(s => s.scale)
  const setScale = useThemeStore(s => s.setScale)
  return (
    <div
      role="radiogroup"
      aria-label="Display size"
      className={cx('seg', block && 'w-full')}
    >
      {DISPLAY_SCALES.map(value => {
        const on = scale === value
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setScale(value)}
            className="seg-btn min-w-11 !px-1.5 tabular-nums"
          >
            {value}%
          </button>
        )
      })}
    </div>
  )
}

/** Accent colour picker: 36px swatches (44px on touch); the picked one carries a check. */
export function AccentSwatches() {
  const accent = useThemeStore(s => s.accent)
  const setAccent = useThemeStore(s => s.setAccent)
  return (
    <div role="radiogroup" aria-label="Accent colour" className="flex flex-wrap gap-1">
      {(Object.entries(ACCENTS) as [AccentName, (typeof ACCENTS)[AccentName]][]).map(([name, preset]) => {
        const on = accent === name
        return (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={preset.label}
            title={preset.label}
            onClick={() => setAccent(name)}
            className="grid h-9 w-9 place-items-center rounded-full [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          >
            <span
              // The hairline keeps a dark swatch (Slate) visible on the dark surface.
              className={cx('grid h-6 w-6 place-items-center rounded-full border border-line-strong ring-offset-2 ring-offset-surface', on && 'ring-2 ring-line-strong')}
              style={{ backgroundColor: preset.hex }}
            >
              {on && <Check className="h-3.5 w-3.5" style={{ color: `rgb(${preset.onAccent})` }} strokeWidth={3} aria-hidden />}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** Web Push toggle, or why it isn't available here — the one control every way in renders (the avatar menu, the More
 *  sheet, Settings → Notifications). `menu` (the avatar menu, the More sheet): a menu line, "Turn on notifications";
 *  `switch` (Settings → Notifications → Devices): a "This device" row with a Switch, like the Morning push's rows below
 *  it (review, 14.12.2026). Every mode keeps the same why-not lines. `className` styles the menu line. */
/** `tile`: how the menu's row draws its icon (the phone's More sheet puts it on a colour). */
export function NotificationsControl({ className = 'menu-item', mode = 'menu', tile }: { className?: string; mode?: 'menu' | 'switch'; tile?: (icon: typeof Bell) => ReactNode }) {
  const push = usePushNotifications()
  const pad = mode === 'switch' ? 'py-1.5' : tile ? 'px-3 py-2.5' : 'px-2.5 py-1.5'
  if (!push.supported) {
    return (
      <p className={cx(pad, 'text-meta text-fg-muted')}>
        Notifications aren't supported here. On iOS, add the site to your Home Screen first.
      </p>
    )
  }
  // 223 (owner, 09.12.2026: "Push only to mobile."): a computer's switch would subscribe a browser no push reaches.
  if (push.mobile === false) {
    return <p className={cx(pad, 'text-meta text-fg-muted')}>Pushes go to mobile devices only</p>
  }
  if (mode === 'switch') {
    return (
      <div className="flex items-center justify-between gap-4 py-1">
        <div className="min-w-0 flex-1">
          <p className="text-body font-medium text-fg">This device</p>
          <p className="text-meta text-fg-muted">{push.busy ? 'Working…' : push.enabled ? "Pushes arrive on this device's lock screen." : 'Off: no pushes here.'}</p>
        </div>
        <Switch on={push.enabled} disabled={push.busy} label="Notifications on this device"
          onChange={on => (on ? push.enable() : push.disable())} />
      </div>
    )
  }
  const Icon = push.enabled ? BellOff : Bell
  return (
    <>
      <button
        type="button"
        onClick={() => (push.enabled ? push.disable() : push.enable())}
        disabled={push.busy}
        className={cx(className, 'disabled:opacity-50')}
      >
        {tile ? tile(Icon) : <Icon className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />}
        {/* While it works the words stay and a spinner covers them (Button's own loading look). */}
        <span className="relative flex-1 text-left" aria-busy={push.busy || undefined}>
          <span className={cx(push.busy && 'invisible')}>{push.enabled ? 'Turn off notifications' : 'Turn on notifications'}</span>
          {push.busy && <span aria-hidden className="absolute inset-y-0 left-0 grid place-items-center"><span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" /></span>}
        </span>
      </button>
      {push.enabled && <p className={cx(tile ? 'px-3 pb-2' : 'px-2.5 pb-1', 'text-meta text-fg-muted')}>Pushes arrive on this device's lock screen.</p>}
    </>
  )
}

type User = ReturnType<typeof useAuth>['user']

function initialOf(user: User): string {
  const meta = user?.user_metadata as Record<string, unknown> | undefined
  const name = typeof meta?.full_name === 'string' ? meta.full_name : ''
  const source = name || (user?.email ?? '')
  return (source.trim()[0] ?? '').toUpperCase()
}

/** 36px round avatar: the account's initial on the accent tint. */
export function UserAvatar({ user }: { user: User }) {
  const initial = initialOf(user)
  return (
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-50 text-ui font-semibold text-accent-700 ring-1 ring-line-strong">
      {initial || <UserRound className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden />}
    </span>
  )
}

export function SettingsMenu() {
  const { user } = useAuth()

  return (
    <Menu>
      <MenuButton aria-label="Settings and account" title="Settings" className="grid h-11 w-11 shrink-0 place-items-center rounded-full">
        <UserAvatar user={user} />
      </MenuButton>

      <MenuItems
        anchor={{ to: 'bottom end', gap: 8, padding: 12 }}
        className="menu w-[min(19rem,calc(100vw-24px))]"
      >
        {user?.email && (
          <div className="px-2.5 pb-2 pt-1.5">
            <p className="text-micro text-fg-faint">Signed in as</p>
            {/* Wraps instead of cutting: a Truncate bubble inside a Menu counts as a
                press outside it, so reading a long address would close the menu. */}
            <p className="break-all text-body font-semibold text-fg">{user.email}</p>
          </div>
        )}
        <div className="menu-sep" />

        <p className="menu-label">Appearance</p>
        <div className="px-2.5 pb-2"><ThemeSwitch block /></div>

        <p className="menu-label">Accent</p>
        <div className="px-1.5 pb-1.5"><AccentSwatches /></div>

        <div className="menu-sep" />
        <NotificationsControl />
        <div className="menu-sep" />

        <MenuItem>
          <Link to="/settings" className="menu-item">
            <Settings className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />Settings
          </Link>
        </MenuItem>
        <MenuItem>
          <Link to="/settings?tab=subscriptions" className="menu-item">
            <Plug className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />Subscriptions
          </Link>
        </MenuItem>
        <MenuItem>
          <Link to="/developer" className="menu-item">
            <Code2 className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />Developer
          </Link>
        </MenuItem>
        <div className="menu-sep" />
        <MenuItem>
          <button type="button" onClick={() => signOut()} className="menu-item">
            <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />Sign out
          </button>
        </MenuItem>
      </MenuItems>
    </Menu>
  )
}
