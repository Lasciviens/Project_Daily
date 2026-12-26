import { ChevronRight, Star } from 'lucide-react'
import type { SsCandidate, SsQueryOutcome } from '../../../scraper/ssTypes'
import type { SearchResponse } from '../../../scraper/ssApi'
import { useScrapePrefs } from '../../../scraper/useScrape'
import { BASIS_LABEL, mediaCount, playersText, playsRetroAchievements } from './tgScrapeModel'
import { TgBasisBadges, TgCandidateCover, TgChip, TgFlagChips } from './TgScrapeParts'
import { TgRetroMark } from './TgRetroMark'
import { Truncate, cx } from '../../../../../shared/ui'
import { num } from '../../../../../shared/utils/number'

function outcomeText(o: SsQueryOutcome): string {
  const what = BASIS_LABEL[o.kind]
  if (o.status === 'ok') return `${what}: ${o.count} result${o.count === 1 ? '' : 's'}`
  if (o.status === 'no_match') return `${what}: nothing`
  if (o.status === 'skipped') return `${what}: ${o.message ?? 'not searched'}`
  return `${what}: ${o.message ?? 'failed'}`
}

function ResultRow({ c, active, onPick, regions, yourSystem }: { c: SsCandidate; active: boolean; onPick: () => void; regions: string[]; yourSystem: number | null }) {
  const onYourSystem = yourSystem != null && c.system.id === yourSystem
  const extras = [
    c.values.genres ? (c.values.genres as string[]).slice(0, 2).join(', ') : null,
    playersText(c.values.players),
    mediaCount(c),
  ].filter(Boolean).join(' · ')
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        aria-current={active ? 'true' : undefined}
        className={cx('card flex w-full items-center gap-3 p-2.5 text-left transition-colors', active ? '!border-accent-500 !bg-accent-50' : 'hover:border-line-strong')}
      >
        <TgCandidateCover candidate={c} regions={regions} width={200} className="h-24 w-[72px] shrink-0 overflow-hidden rounded-md bg-surface-2" />
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <Truncate lines={2} className="text-ui font-semibold text-fg">{String(c.values.title ?? `#${c.jeu_id}`)}</Truncate>
            {c.note20 != null && (
              <span className="flex shrink-0 items-center gap-1 text-meta font-semibold tabular-nums text-fg-2" title="ScreenScraper's community score, out of 20">
                <Star className="h-3 w-3 fill-star" strokeWidth={0} aria-hidden />{c.note20}/20
              </span>
            )}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1">
            {c.system.name && <TgChip tone={onYourSystem ? 'good' : 'neutral'}>{onYourSystem ? `✓ ${c.system.name}` : c.system.name}</TgChip>}
            {c.values.release_year != null && <TgChip>{String(c.values.release_year)}</TgChip>}
            <TgBasisBadges basis={c.matched_by} />
            <TgFlagChips flags={c.flags} />
            {playsRetroAchievements(c) && <TgRetroMark />}
          </span>
          <Truncate className="mt-1 text-meta text-fg-muted">{[c.values.publisher, extras].filter(Boolean).join(' · ')}</Truncate>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-fg-faint" aria-hidden />
      </button>
    </li>
  )
}

/** What the search found: every result (exact ones first, your game's system
 *  marked) and, in one quiet line, how each lookup went. */
export function TgScrapeResults({ response, searching, error, refused = null, pickedId, onPick, canApply, systemHint }: {
  response: SearchResponse | null
  searching: boolean
  error: string | null
  /** ScreenScraper's refusal, said over the form already: not repeated per lookup, and never read as "nothing found". */
  refused?: string | null
  pickedId: string | null
  onPick: (c: SsCandidate) => void
  canApply: boolean
  systemHint: { id: number; name: string } | null
}) {
  const { prefs } = useScrapePrefs()
  if (searching && !response) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label="Searching">
        {[0, 1, 2].map(i => <div key={i} className="skeleton h-[116px] !rounded-card" />)}
      </div>
    )
  }
  if (error && !response) return <p role="alert" data-tone="danger" className="tone-soft rounded-row px-3 py-2 text-body text-danger">{error}</p>
  if (!response) return null
  const list = response.candidates
  const errors = response.outcomes.filter(o => o.status === 'error' && o.message !== refused)
  const quiet = response.outcomes.filter(o => o.status !== 'error')
  return (
    <section aria-label="Results" className={cx('flex flex-col gap-2', searching && 'opacity-60')}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-1">
        <h2 className="section-label">{list.length} result{list.length === 1 ? '' : 's'}</h2>
        {response.remaining_today != null && (
          <span className="text-micro tabular-nums text-fg-muted">{num(response.remaining_today)} requests left today</span>
        )}
      </div>
      {quiet.length > 0 && <p className="px-1 text-meta text-fg-muted">{quiet.map(outcomeText).join(' · ')}</p>}
      {errors.map((o, i) => (
        <p key={i} data-tone="danger" className="tone-soft rounded-row px-3 py-2 text-meta text-danger">{outcomeText(o)}</p>
      ))}
      {list.length === 0 && refused ? null : list.length === 0 ? (
        <p className="card p-4 text-body sm:p-5 text-fg-muted">
          Nothing found. Try a shorter name, set the system to "Any system", or add a CRC/MD5 from the ROM — a hash finds the exact dump even under another name.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {list.map(c => (
            <ResultRow key={c.jeu_id} c={c} active={c.jeu_id === pickedId} onPick={() => onPick(c)} regions={prefs.regions} yourSystem={systemHint?.id ?? null} />
          ))}
        </ul>
      )}
      {!canApply && list.length > 0 && <p className="px-1 text-meta text-fg-muted">Pick a game above to save a result to it.</p>}
    </section>
  )
}
