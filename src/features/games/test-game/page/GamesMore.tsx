import type { ReactNode } from 'react'
import { Menu, MenuButton, MenuItem, MenuItems, MenuSeparator } from '@headlessui/react'
import { Check, Copy, Dices, Ellipsis, Eye, EyeOff, Gamepad2, List, Monitor, Plus, RefreshCw, Settings2, Timer, WandSparkles } from 'lucide-react'
import { cx } from '../../../../shared/ui'
import { useGamesPrefs } from '../../prefs/useGamesPrefs'
import { useTestGameStore } from '../testGameStore'
import { useTgAddGame } from '../components/tgAddGame'
import { useTgPlatformPrefs } from '../components/tgPlatformPrefs'
import { useRefreshLibraryAction } from '../components/useRefreshLibraryAction'

/** One line of the menu; `tip` is its full words (hover, a long press, a screen reader) and starts with its own. */
function Line({ icon, label, tip, count, on, onClick }: {
  icon: ReactNode; label: string; tip: string; count?: number
  /** A switch's state (List, Show hidden): the line carries a ✓ while it is on. */
  on?: boolean
  onClick: () => void
}) {
  return (
    <MenuItem>
      {/* Headless UI makes every line a plain menuitem, so a switch says its state in its name. */}
      <button type="button" title={tip} aria-label={on == null ? tip : `${tip}: ${on ? 'on' : 'off'}`} onClick={onClick} className="menu-item data-[focus]:bg-surface-hover">
        <span aria-hidden className="shrink-0 [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
        <span className="min-w-0 flex-1">{label}</span>
        {count != null && count > 0 && <span className="text-meta tabular-nums text-fg-muted">{count.toLocaleString('en-GB')}</span>}
        {on != null && <Check aria-hidden className={cx('h-4 w-4 shrink-0 text-accent-600', !on && 'invisible')} />}
      </button>
    </MenuItem>
  )
}

/**
 * The page's ⋯: the screens without a tab of their own (the lead's proposal, the owner's "Ok", 24.12.2026) and what is
 * for the whole library.
 */
export function GamesMore({ phone, hidden, onRandom }: {
  phone: boolean
  /** Hidden games in the library: the line that shows them is there only when there are some. */
  hidden: number
  /** Opens a random game of the open list; absent where there is no list. */
  onRandom?: () => void
}) {
  const section = useTestGameStore(s => s.section)
  const setSection = useTestGameStore(s => s.setSection)
  const view = useTestGameStore(s => s.view)
  const setView = useTestGameStore(s => s.setView)
  const showHidden = useTestGameStore(s => s.showHidden)
  const setShowHidden = useTestGameStore(s => s.setShowHidden)
  const openFields = useTestGameStore(s => s.setScrapeSettingsOpen)
  const openAdd = useTgAddGame(s => s.setOpen)
  const openLeftOut = useTgPlatformPrefs(s => s.setOpen)
  const leftOut = useGamesPrefs().prefs.excludedPlatforms.length
  const refresh = useRefreshLibraryAction()
  return (
    <Menu>
      <MenuButton aria-label="More" title="More" className="icon-btn !h-9 !w-9 data-[open]:bg-surface-hover [@media(pointer:coarse)]:!h-11 [@media(pointer:coarse)]:!w-11">
        <Ellipsis aria-hidden className="h-5 w-5" />
      </MenuButton>
      <MenuItems anchor={{ to: 'bottom end', gap: 6, padding: 12 }} transition className="menu w-56 overflow-y-auto transition duration-150 ease-out data-[closed]:-translate-y-1 data-[closed]:opacity-0">
        {phone && <Line icon={<Plus />} label="Add game" tip="Add game — by hand" onClick={() => openAdd(true)} />}
        {onRandom && <Line icon={<Dices />} label="Random" tip="Random — open one of the games shown (R)" onClick={onRandom} />}
        {section === 'library' && !phone && <Line icon={<List />} label="List" tip="List — one row per game instead of covers" on={view === 'list'} onClick={() => setView(view === 'list' ? 'grid' : 'list')} />}
        {hidden > 0 && <Line icon={<Eye />} label="Show hidden" tip="Show hidden games among the rest" count={hidden} on={showHidden} onClick={() => setShowHidden(!showHidden)} />}
        {(phone || onRandom || hidden > 0) && <MenuSeparator className="menu-sep" />}
        <Line icon={<Monitor />} label="Steam" tip="Steam — your library, achievements and store pages" onClick={() => setSection('steam')} />
        <Line icon={<Gamepad2 />} label="PlayStation" tip="PlayStation — your library, play time and trophies" onClick={() => setSection('playstation')} />
        <Line icon={<Timer />} label="IGDB" tip="IGDB — game length, scores and links" onClick={() => setSection('igdb')} />
        <MenuSeparator className="menu-sep" />
        <Line icon={<WandSparkles />} label="Scrape one" tip="Scrape one game on ScreenScraper" onClick={() => setSection('scrape')} />
        <Line icon={<Settings2 />} label="What to save" tip="What to save from a scrape" onClick={() => openFields(true)} />
        <MenuSeparator className="menu-sep" />
        <Line icon={<Copy />} label="Duplicates" tip="Duplicates — find the games you have twice" onClick={() => setSection('duplicates')} />
        <Line icon={<EyeOff />} label="Left-out platforms" tip="Left-out platforms — not counted in stats, choose which" count={leftOut} onClick={() => openLeftOut(true)} />
        <Line icon={<RefreshCw className={refresh.busy ? 'animate-spin' : ''} />} label="Refresh" tip="Refresh the library now" onClick={() => { void refresh.run() }} />
      </MenuItems>
    </Menu>
  )
}
