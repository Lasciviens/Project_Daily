import { TriangleAlert } from 'lucide-react'
import { useSsServers } from '../../../scraper/ssServers'
import { serversLine } from './tgScrapeModel'

/** One line only when ScreenScraper's servers say something is wrong; nothing when all is well. */
export function TgScrapeServers() {
  const line = serversLine(useSsServers(s => s.servers))
  if (!line) return null
  return (
    <p role="status" title={line.title} className="flex items-start gap-1.5 text-[12px] leading-snug text-[var(--tg-red)]">
      <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /> {line.text}
    </p>
  )
}
