import { create } from 'zustand'
import type { SsServers } from './ssTypes'

// ScreenScraper's own server status, as the last answer of the function told it (every ScreenScraper answer carries
// it, so nothing is asked for it). Kept for ten minutes: it is a five-minute average, and an old "busy" is no news.

const KEEP_MS = 10 * 60_000
let forget: ReturnType<typeof setTimeout> | undefined

export const useSsServers = create<{ servers: SsServers | null }>()(() => ({ servers: null }))

/** `servers` of an answer; an answer that says nothing about them (or nothing readable) leaves what is known. */
export function noteServers(raw: unknown): void {
  const s = raw as Partial<SsServers> | null | undefined
  if (s?.state !== 'closed' && s?.state !== 'busy' && s?.state !== 'ok') return
  useSsServers.setState({ servers: { state: s.state, cpu: typeof s.cpu === 'number' && Number.isFinite(s.cpu) ? s.cpu : null } })
  clearTimeout(forget)
  forget = setTimeout(() => useSsServers.setState({ servers: null }), KEEP_MS)
}
