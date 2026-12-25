import { Trophy } from 'lucide-react'

const WORDS = 'RetroAchievements: ScreenScraper lists your exact ROM file as compatible with it'

/**
 * The matched dump works with RetroAchievements (playsRetroAchievements decides). A file of its own: the detail's
 * record reads it too, and through TgScrapeParts the bundler gave every page of the app one icon more to download.
 */
export function TgRetroMark() {
  return (
    <span role="img" title={WORDS} aria-label={WORDS} className="inline-flex h-[22px] items-center gap-1 rounded-md bg-[var(--tg-green-soft)] px-1.5 text-[11px] font-semibold text-[var(--tg-green)]">
      <Trophy className="h-3 w-3" strokeWidth={2.2} aria-hidden /> RetroAchievements
    </span>
  )
}
