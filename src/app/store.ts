import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { applyAccent, DEFAULT_ACCENT, resolveAccent, type AccentName } from '../shared/theme/accent'

interface UIState {
  isDevRequestsOpen: boolean
  isAIOpen:        boolean
  // Training → Coach asks the panel for a coach chat: `n` counts the asks, so the panel starts one each time.
  aiRequest:       { mode: 'coach'; n: number } | null
  isCommandBarOpen:boolean
  // The phone header hides on scroll-down, driven by <main>'s scroll.
  chromeHidden:    boolean
  toggleDevRequests: () => void
  closeDevRequests:  () => void
  toggleAI:      () => void
  openAI:        () => void
  openCoachChat: () => void
  closeAI:       () => void
  openCommandBar:  () => void
  closeCommandBar: () => void
  /** `end`: the furthest the page scrolls. */
  reportScroll:  (y: number, end: number) => void
  resetChrome:   () => void
}

// Last observed scrollTop — module-scoped (not reactive state; only the derived
// boolean needs to trigger re-renders).
let lastChromeY = 0
/** Until when a scroll is the bars' own doing: they take or give room as they go, so the browser moves the page a little. */
let chromeSettles = 0
const CHROME_SETTLES_MS = 350
/** What the header gives back when it goes: its 52px and the phone's clock room (62px), rounded up. */
const CHROME_ROOM = 120
const HIDES_FROM = 64
/** The page is about to be scrolled by the app itself, to hold it still: no finger moved, so the phone's bars stay as they are. */
export const holdChrome = (by: number): void => { lastChromeY += by }

export const useUIStore = create<UIState>((set) => ({
  isDevRequestsOpen: false,
  isAIOpen:         false,
  aiRequest:        null,
  isCommandBarOpen: false,
  chromeHidden:     false,
  toggleDevRequests: () => set(s => ({ isDevRequestsOpen: !s.isDevRequestsOpen, isAIOpen: false })),
  closeDevRequests:  () => set({ isDevRequestsOpen: false }),
  toggleAI:      () => set(s => ({ isAIOpen: !s.isAIOpen, isDevRequestsOpen: false })),
  openAI:        () => set({ isAIOpen: true,  isDevRequestsOpen: false }),
  openCoachChat: () => set(s => ({ isAIOpen: true, isDevRequestsOpen: false, aiRequest: { mode: 'coach', n: (s.aiRequest?.n ?? 0) + 1 } })),
  closeAI:       () => set({ isAIOpen: false }),
  openCommandBar:  () => set({ isCommandBarOpen: true }),
  closeCommandBar: () => set({ isCommandBarOpen: false }),
  reportScroll: (y, end) => set(s => {
    const last = lastChromeY
    lastChromeY = y
    // At the top it is always there, whatever else is going on: from here no scroll can bring it back.
    if (y <= 0) return s.chromeHidden ? { chromeHidden: false } : s
    // Without this the header flutters at the end of a page: hidden, the page scrolls less far, the browser moves it back up,
    // and that reads as a finger going up (29.12.2026, the Goals page).
    if (Date.now() < chromeSettles) return s
    // Hide once past a threshold scrolling down; show on any real upward move.
    // Small dead-zone so scroll jitter can't flap the header.
    let hidden = s.chromeHidden
    // Only on a page that still scrolls past that point without the header: a shorter one keeps it.
    if (y > last + 6 && y > HIDES_FROM && (hidden || end > HIDES_FROM + CHROME_ROOM)) hidden = true
    else if (y < last - 6 && y < end - 1) hidden = false
    if (hidden === s.chromeHidden) return s
    chromeSettles = Date.now() + CHROME_SETTLES_MS
    return { chromeHidden: hidden }
  }),
  resetChrome: () => { lastChromeY = 0; chromeSettles = 0; set({ chromeHidden: false }) },
}))

// ─── Sidebar ──────────────────────────────────────────────────────────────────

interface SidebarState {
  /** The desktop sidebar is folded to its icon rail (the persisted preference). */
  collapsed: boolean
  /**
   * A page that starts with the sidebar folded (`collapseSidebar` in the nav
   * registry, e.g. Games) holds its own state here while it is open, so the
   * toggle there never changes the preference other pages use. null = none.
   */
  pageCollapsed: boolean | null
  toggle: () => void
  /** Called on every route change: whether the new page folds the sidebar by default. */
  enterRoute: (collapsesByDefault: boolean) => void
}

export const useSidebarStore = create<SidebarState>()(
  persist(
    (set) => ({
      collapsed: false,
      pageCollapsed: null,
      toggle: () => set(s => (s.pageCollapsed != null ? { pageCollapsed: !s.pageCollapsed } : { collapsed: !s.collapsed })),
      enterRoute: (collapsesByDefault) => set({ pageCollapsed: collapsesByDefault ? true : null }),
    }),
    { name: 'app-sidebar', partialize: (s) => ({ collapsed: s.collapsed }) },
  ),
)

/**
 * Whether the desktop sidebar is folded right now: the page's own state wins. Until the store has entered
 * the route (`enterRoute`, which runs after the page's own first measures), the route's default does, so a
 * page that folds the sidebar (Games) is drawn folded from its first frame: opened and then animated shut,
 * it slid the whole page 164px on every load (a layout shift).
 */
export const selectSidebarCollapsed = (routeFolds: boolean) => (s: SidebarState) => s.pageCollapsed ?? (routeFolds || s.collapsed)

// ─── Toast ────────────────────────────────────────────────────────────────────

export type ToastType = 'success' | 'error' | 'loading' | 'info' | 'warning'

/** `tip`: the button's full words (its hover title and accessible name; a long press shows it on touch) — starts with
 *  the label's first word (owner, 24.11.2026: short buttons). */
export interface ToastAction { label: string; onClick: () => void; tip?: string }

export interface Toast {
  id:      string
  type:    ToastType
  message: string
  action?: ToastAction   // e.g. an "Undo" button on a destructive-action snackbar
  /** A second button left of `action` ("Add details" beside "Undo"). */
  extra?:  ToastAction
}

interface ToastState {
  toasts: Toast[]
  show:   (message: string, type?: ToastType, durationMs?: number, action?: ToastAction, extra?: ToastAction) => string
  dismiss:(id: string) => void
}

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  show: (message, type = 'info', durationMs, action, extra) => {
    const id = Math.random().toString(36).slice(2)
    // Every action now reports its result (owner, 13.10.2026), so three quick
    // taps of the same button must read as one message, not a stack of three:
    // a plain toast with the same text and kind replaces the one on screen
    // (and restarts its timer). Toasts with buttons (Undo) never merge — each
    // one undoes its own action.
    const same = (t: Toast) => !action && !t.action && t.type === type && t.message === message && type !== 'loading'
    set(s => ({ toasts: [...s.toasts.filter(t => !same(t)), { id, type, message, action, extra }] }))
    // loading toasts stay until manually dismissed; action snackbars linger
    // longer (you need time to hit Undo); others auto-dismiss.
    const ms = durationMs ?? (type === 'loading' ? 0 : action ? 6000 : type === 'error' ? 5000 : 3000)
    if (ms > 0) setTimeout(() => get().dismiss(id), ms)
    return id
  },
  dismiss: (id) => set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),
}))

// Convenience helpers — import these instead of the store directly
export const toast = {
  success: (msg: string) => useToastStore.getState().show(msg, 'success'),
  error:   (msg: string) => useToastStore.getState().show(msg, 'error'),
  loading: (msg: string) => useToastStore.getState().show(msg, 'loading'),
  info:    (msg: string) => useToastStore.getState().show(msg, 'info'),
  /** `durationMs`: longer for a line with a reason and a time to read (Apple Calendar's send, appleSendRules). */
  warning: (msg: string, durationMs?: number) => useToastStore.getState().show(msg, 'warning', durationMs),
  dismiss: (id: string)  => useToastStore.getState().dismiss(id),
  // The result of a done action with its Undo ("Task deleted · Undo").
  // onUndo runs if the user taps "Undo" before it expires.
  undo: (msg: string, onUndo: () => void, durationMs = 6000) => {
    const id = useToastStore.getState().show(msg, 'success', durationMs, {
      label: 'Undo',
      onClick: () => { onUndo(); useToastStore.getState().dismiss(id) },
    })
    return id
  },
  /** A done-snackbar with Undo plus one more step ("Bought" · Add details · Undo). Both buttons close it. */
  doneWith: (msg: string, extra: ToastAction, onUndo: () => void, durationMs = 7000) => {
    const close = () => useToastStore.getState().dismiss(id)
    const id = useToastStore.getState().show(msg, 'success', durationMs,
      { label: 'Undo', onClick: () => { onUndo(); close() } },
      { label: extra.label, tip: extra.tip, onClick: () => { extra.onClick(); close() } })
    return id
  },
  /** A done-snackbar with one next step and no Undo ("Task done" · On Fri 11.12.2026). The button closes it. */
  doneOffer: (msg: string, step: ToastAction, durationMs = 7000) => {
    const id = useToastStore.getState().show(msg, 'success', durationMs,
      { label: step.label, tip: step.tip, onClick: () => { step.onClick(); useToastStore.getState().dismiss(id) } })
    return id
  },
}

// ─── Google sign-in (Google Tasks; the name is from when it served Google Calendar too) ──

interface CalendarState {
  accessToken:         string | null
  expiresAt:           number | null
  setAccessToken:          (token: string | null, expiresIn?: number) => void
}

export const useCalendarStore = create<CalendarState>()(
  persist(
    (set) => ({
      accessToken:         null,
      expiresAt:           null,
      setAccessToken: (token, expiresIn) => set({
        accessToken: token,
        expiresAt:   token && expiresIn ? Date.now() + expiresIn * 1000 : null,
      }),
    }),
    // Only the token is kept: the Google calendars a device once picked (`selectedCalendarIds`, gone with Google
    // Calendar, 25.11.2026) drop out of storage at the next write — their ids name the account.
    { name: 'calendar-token', partialize: (s) => ({ accessToken: s.accessToken, expiresAt: s.expiresAt }) }
  )
)

// ─── Theme ────────────────────────────────────────────────────────────────────

export type ThemePreference = 'light' | 'dark' | 'system'
/** Settings → Appearance → Display size: the root font size in %. The app is
 *  rem-based and PageBoard steps are measured in rem, so 90 % on a monitor
 *  shows the next wider layout (like 90 % browser zoom). */
export type DisplayScale = 80 | 90 | 100 | 110 | 125
export const DISPLAY_SCALES: DisplayScale[] = [80, 90, 100, 110, 125]
const resolveScale = (v: unknown): DisplayScale => (DISPLAY_SCALES.includes(v as DisplayScale) ? v as DisplayScale : 100)

interface ThemeState {
  theme:     ThemePreference
  accent:    AccentName
  scale:     DisplayScale
  setTheme:  (theme: ThemePreference) => void
  setAccent: (accent: AccentName) => void
  setScale:  (scale: DisplayScale) => void
}

/** Root font size; index.html's inline script sets the same value before first paint. */
function applyScale(scale: DisplayScale) {
  document.documentElement.style.fontSize = scale === 100 ? '' : `${scale}%`
}

function applyTheme(theme: ThemePreference, accent: AccentName) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
  // The accent's light and dark variants are inline styles on <html>, so they
  // must be re-applied AFTER the .dark toggle, or the old mode's accent sticks.
  applyAccent(accent)
}

// Storage key matches the inline script in index.html, which stamps .dark
// on <html> before first paint (reading the same persisted value) so the
// page never flashes the wrong theme for a frame while React boots.
// version 1 (2026-09-26): the accent moved in here from its own
// 'accent-theme' key, and everyone starts on the new default (blue) once —
// the whole site was re-themed around it.
export const useThemeStore = create<ThemeState>()(
  persist(
    (set, get) => ({
      theme:  'system',
      accent: DEFAULT_ACCENT,
      scale:  100,
      setTheme:  (theme)  => { applyTheme(theme, get().accent); set({ theme }) },
      setAccent: (accent) => { applyAccent(accent); set({ accent }) },
      setScale:  (scale)  => { applyScale(scale); set({ scale }) },
    }),
    {
      name: 'theme-preference',
      // version 2 (2026-09-29): Display size added; a version-1 state keeps
      // its theme and accent and starts at 100 %.
      // version 3 (2026-09-29): the Animations setting is gone (the full motion
      // set is always on); a saved `motion` field is dropped.
      version: 3,
      migrate: (persisted, version) => {
        const old = { ...((persisted ?? {}) as Partial<ThemeState> & { motion?: unknown }) }
        delete old.motion
        if (version >= 1) return { ...old, scale: resolveScale(old.scale) } as ThemeState
        try { localStorage.removeItem('accent-theme') } catch { /* private mode */ }
        return { theme: old.theme ?? 'system', accent: DEFAULT_ACCENT, scale: 100 } as ThemeState
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.accent = resolveAccent(state.accent)
          state.scale = resolveScale(state.scale)
        }
      },
    }
  )
)

/** Applies the persisted theme + accent once on boot (the inline script only stamps .dark). */
export function applyStoredTheme() {
  const { theme, accent, scale } = useThemeStore.getState()
  applyTheme(theme, accent)
  applyScale(scale)
}

// The inline script only fires once, on load — this keeps the DOM in sync
// if the OS-level preference flips while the tab stays open (e.g. macOS's
// automatic light→dark at sunset) and the user hasn't overridden to an
// explicit light/dark choice.
if (typeof window !== 'undefined') {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    const { theme, accent } = useThemeStore.getState()
    if (theme === 'system') applyTheme('system', accent)
  })
}
