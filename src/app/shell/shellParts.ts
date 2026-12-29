import { lazy } from 'react'
import { lazyPart } from '../../shared/utils/lazyPage'
import { CONTROL_MOTION_PARTS } from '../../shared/ui/controlMotion'
import { SELECT_PART } from '../../shared/components/selectPart'

// What the shell opens on demand, kept out of the first download of every
// page: the ⌘K palette's body, Ask AI and the Requests drawer. AppShell loads
// their code once the first page is drawn with its data (whenSettled), before
// the other pages, and then mounts the two drawers closed, as they always were.
export const CommandPalette = lazyPart('command-palette', () => import('../../shared/components/CommandPalette').then(m => m.CommandPalette))
export const AIPanel = lazyPart('ai-panel', () => import('../../features/ai/chat/AskAiPanel').then(m => m.AskAIPanel))
export const DevRequestsDrawer = lazyPart('dev-requests-drawer', () => import('../../features/devRequests/components/DevRequestsDrawer').then(m => m.DevRequestsDrawer))

/** The line over a page whose data could not be read: needed as soon as the page is drawn, so AppShell mounts it then. */
export const ReadTrouble = lazyPart('read-trouble', () => import('./ReadTrouble').then(m => m.ReadTrouble))

const noJobs = () => null
/** The opening jobs (AppBootstrap): loaded as soon as the sign-in is confirmed. They draw nothing, so when their code can't be loaded
 *  nothing stands there and nothing is reloaded (unlike a lazyPart: the page is already in use) — the next start runs them. */
export const AppJobs = lazy(() => import('./AppJobs').then(m => ({ default: m.AppJobs }), () => ({ default: noJobs })))

export const OfflineBanner = lazyPart('offline-banner', () => import('../../shared/components/OfflineBanner').then(m => m.OfflineBanner))

// The shared controls' motion comes first: it is small, and it is what the next tap shows.
export const SHELL_PARTS = [...CONTROL_MOTION_PARTS, SELECT_PART, OfflineBanner, CommandPalette, AIPanel, DevRequestsDrawer]
