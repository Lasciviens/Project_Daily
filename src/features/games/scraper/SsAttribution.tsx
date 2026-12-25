/** "Data and media from ScreenScraper.fr" — their media is CC BY-NC-SA. */
export function SsAttribution({ className = '' }: { className?: string }) {
  return (
    <p className={`text-micro text-fg-faint ${className}`}>
      Data and media from{' '}
      <a href="https://www.screenscraper.fr" target="_blank" rel="noreferrer" className="underline decoration-dotted underline-offset-2">ScreenScraper.fr</a>
      {' '}(CC BY-NC-SA).
    </p>
  )
}
