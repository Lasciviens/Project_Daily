import { lazyPart } from '../../shared/utils/lazyPage'
import { CONTROL_MOTION_PARTS } from '../../shared/ui/controlMotion'

// What the shell opens on demand, kept out of the first download of every
// page: the ⌘K palette's body, Ask AI and the Requests drawer. AppShell loads
// their code once the first page is drawn with its data (whenSettled), before
// the other pages, and then mounts the two drawers closed, as they always were.
export const CommandPalette = lazyPart('command-palette', () => import('../../shared/components/CommandPalette').then(m => m.CommandPalette))
export const AIPanel = lazyPart('ai-panel', () => import('../../features/ai/chat/AskAiPanel').then(m => m.AskAIPanel))
export const DevRequestsDrawer = lazyPart('dev-requests-drawer', () => import('../../features/devRequests/components/DevRequestsDrawer').then(m => m.DevRequestsDrawer))

// The shared controls' motion comes first: it is small, and it is what the next tap shows.
export const SHELL_PARTS = [...CONTROL_MOTION_PARTS, CommandPalette, AIPanel, DevRequestsDrawer]
