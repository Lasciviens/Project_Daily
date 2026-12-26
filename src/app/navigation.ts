import {
  Home, CalendarDays, UtensilsCrossed, ShoppingBag, Clapperboard, Dumbbell, HeartPulse, Star, Gamepad2,
  Briefcase, FolderKanban, Code2, Settings, BookOpen, Trophy, Bell, Cake, Target, type LucideIcon,
} from 'lucide-react'

// ─────────────────────────────────────────────────────────────────────────────
//  The ONE navigation registry (THEME.md §6.1). The sidebar, the top-bar and
//  phone-header titles, the phone tab bar, the More sheet and the command bar
//  all read this list. Adding a page = one entry here (plus its route).
//  Routes are stable; deep links never break when an entry moves group.
// ─────────────────────────────────────────────────────────────────────────────

export type NavGroupId = 'overview' | 'life' | 'play' | 'work' | 'system'

export interface NavEntry {
  id: string
  label: string
  path: string
  icon: LucideIcon
  group: NavGroupId
  /** Paths that light this entry up (default: its own path); `/x/*` takes every path under /x/. */
  match?: string[]
  /** Phone bottom-bar slot (0-based). At most 5 entries carry one. */
  tab?: number
  /** Listed in the phone More sheet, in registry order. */
  more?: boolean
  /** A sub-page of another entry: routable and searchable, but no nav row of its own. */
  parent?: string
  /**
   * The page sizes itself against <main>'s height (a fixed two-pane layout
   * with its own scrolling panes). Everything else flows and scrolls in <main>.
   * No page needs it today (Games did until 24.12.2026).
   */
  fullHeight?: boolean
  /**
   * The desktop sidebar folds to its icon rail whenever this page opens (a
   * grid of covers uses the width); the toggle there is the page's own and
   * leaves the saved preference for every other page alone.
   */
  collapseSidebar?: boolean
  /** Leads the phone More sheet (the rest follow in registry order). */
  moreFirst?: boolean
  /** Extra command-bar search terms. */
  keywords?: string[]
}

export const NAV_GROUPS: { id: NavGroupId; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'life', label: 'Life' },
  { id: 'play', label: 'Media & play' },
  { id: 'work', label: 'Work' },
]

export const NAV: NavEntry[] = [
  { id: 'home', label: 'Home', path: '/home', icon: Home, group: 'overview', tab: 0, keywords: ['dashboard', 'briefing'] },
  { id: 'daily', label: 'Personal', path: '/daily', icon: CalendarDays, group: 'life', tab: 1, keywords: ['daily', 'today', 'tasks', 'schedule', 'agenda'] },
  { id: 'food', label: 'Food', path: '/recipes', icon: UtensilsCrossed, group: 'life', tab: 2, keywords: ['recipes', 'nutrition', 'meals', 'diary'] },
  // Its own page since 06.10.2026 (was a Food sub-page behind a Food | Shop switch).
  { id: 'shop', label: 'Shop', path: '/shop', icon: ShoppingBag, group: 'life', more: true, keywords: ['wishlist', 'buy', 'shopping', 'quick list', 'groceries', 'errands'] },
  { id: 'training', label: 'Training', path: '/training', icon: Dumbbell, group: 'life', tab: 4, keywords: ['hevy', 'workouts', 'today', 'plan', 'program', 'results', 'progress', 'strava'] },
  { id: 'health', label: 'Health', path: '/health', icon: HeartPulse, group: 'life', more: true, keywords: ['apple health', 'sleep', 'steps', 'heart', 'vo2', 'weight'] },
  // Wishes leads the More sheet on purpose: a wish list that has to be hunted
  // for is dead in three weeks, and the 5 primary slots are taken.
  { id: 'wishes', label: 'Wishes', path: '/wishes', icon: Star, group: 'life', more: true, moreFirst: true, keywords: ['places', 'ideas', 'season'] },
  // Important dates: a short label, as the phone's header cut the two words.
  { id: 'dates', label: 'Dates', path: '/dates', icon: Cake, group: 'life', more: true, keywords: ['important dates', 'birthday', 'birthdays', 'anniversary', 'countdown', 'reminder', 'gift', 'name day'] },
  { id: 'goals', label: 'Goals', path: '/goals', icon: Target, group: 'life', more: true, keywords: ['year', 'targets', 'on track', 'resolutions'] },
  { id: 'media', label: 'Media', path: '/media', icon: Clapperboard, group: 'play', tab: 3, keywords: ['movies', 'tv', 'series', 'watch'] },
  { id: 'football', label: 'Football', path: '/football', icon: Trophy, group: 'play', more: true, keywords: ['soccer', 'matches', 'fixtures', 'results', 'table', 'standings', 'galatasaray', 'champions league'] },
  { id: 'books', label: 'Books', path: '/books', icon: BookOpen, group: 'play', more: true, keywords: ['kobo', 'ebook', 'epub', 'send to kobo', 'reading', 'koreader'] },
  { id: 'games', label: 'Games', path: '/games', icon: Gamepad2, group: 'play', more: true, collapseSidebar: true, keywords: ['library', 'steam', 'playstation', 'retro', 'queue', 'backlog', 'scrape', 'wishlist', 'duplicates', 'igdb'] },
  { id: 'work', label: 'Work', path: '/work', icon: Briefcase, group: 'work', more: true, keywords: ['board', 'kanban'] },
  { id: 'projects', label: 'Projects', path: '/projects', icon: FolderKanban, group: 'work', more: true, match: ['/projects', '/projects/*'], keywords: ['phases', 'plan', 'parts', 'log'] },
  // Reached from the avatar menu, the More sheet and the sidebar footer (not a nav group).
  { id: 'settings', label: 'Settings', path: '/settings', icon: Settings, group: 'system', keywords: ['places', 'home', 'work', 'appearance', 'theme', 'display size', 'zoom', 'integrations', 'connections', 'subscriptions'] },
  // Reached from the bell next to the avatar (its "See all") and Settings → Notifications ("Notification center"); a page
  // of its own, no nav row (212).
  { id: 'notifications', label: 'Notifications', path: '/notifications', icon: Bell, group: 'system', parent: 'settings', keywords: ['bell', 'alerts', 'unread', 'push', 'warnings', 'notification center', 'archive'] },
  { id: 'developer', label: 'Developer', path: '/developer', icon: Code2, group: 'system', more: true, keywords: ['activity', 'errors', 'memory', 'audit'] },
]

const matches = (e: NavEntry, pathname: string) =>
  (e.match ?? [e.path]).some(m => (m.endsWith('/*') ? pathname.startsWith(m.slice(0, -1)) : m === pathname))

/** Entries that get a row of their own in the sidebar (sub-pages excluded). */
export const SIDEBAR_ENTRIES = NAV.filter(e => !e.parent)
export const TAB_ENTRIES = NAV.filter(e => e.tab != null).sort((a, b) => a.tab! - b.tab!)
export const MORE_ENTRIES = [...NAV.filter(e => e.more && e.moreFirst), ...NAV.filter(e => e.more && !e.moreFirst)]

/** The entry whose row is active on this path (a sub-page lights its parent). */
export function activeEntry(pathname: string): NavEntry | undefined {
  return SIDEBAR_ENTRIES.find(e => matches(e, pathname))
}

export const isActive = (e: NavEntry, pathname: string) => matches(e, pathname)

/** Title for the shell header: the page's own label (Shop), else its entry's. */
export function routeTitle(pathname: string): string {
  return (NAV.find(e => e.path === pathname) ?? activeEntry(pathname))?.label ?? ''
}

export const isFullHeightRoute = (pathname: string) =>
  NAV.some(e => e.fullHeight && e.path === pathname)

export const collapsesSidebar = (pathname: string) =>
  NAV.some(e => e.collapseSidebar && e.path === pathname)
