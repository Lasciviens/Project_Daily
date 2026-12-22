import { ExternalLink } from 'lucide-react'
import { SectionLabel, Truncate, cx } from '../../../shared/ui'
import { JUSTWATCH_CREDIT, posterUrl } from '../../../integrations/tmdb/client'
import {
  WATCH_WAYS, cinemaStatus, cinemaWords, digitalRelease, digitalWords, isTmdbId, pricesNote, tmdbWatchUrl, whereToWatch,
  type TitleType, type WhereToWatch,
} from '../titleFacts'

/**
 * THE where-to-watch and cinema answer for one title (21.12.2026; "same job, one component"): the title popup
 * (MediaDetailInfo) and the notification center's film and TV panel (NoticeMediaPanel) both render it, so one title gives
 * one answer everywhere.
 *   · Cinema in Norway (films): titleFacts.cinemaStatus, in words that state only TMDB's dates.
 *   · Digital release in Norway (films, 22.12.2026): titleFacts.digitalRelease — TMDB's Norwegian digital date, the one
 *     the `digital_release` notice names; shown only when TMDB lists one.
 *   · Where to watch: Norway's services by way (subscription, free, rent, buy). When TMDB lists nothing for Norway it says
 *     "Not streaming in Norway yet" first and then, under its own title ("Where to watch (US)"), the first of Turkey
 *     and the US it lists — never as a Norwegian answer.
 * Each service is a plain label (its TMDB logo and name): TMDB's API gives no link per service and no prices. One link,
 * Offers, at the end leads to TMDB's watch page for the title (named apart from the popup's own TMDB link to the title's
 * page, 21.12.2026) (built from its checked id, never the answer's `link`), where
 * JustWatch's link to each service is; credited "Streaming data: JustWatch" (TMDB's terms). TMDB's answer is input: every
 * field comes through titleFacts' checks. Nothing when TMDB's answer has neither part.
 */
export function TitleWatchFacts({ raw, type, id, today, className }: {
  /** TMDB's answer for the title (`/movie/{id}` with release_dates and watch/providers, or `/tv/{id}`). */
  raw: unknown
  type: TitleType
  id: unknown
  /** The reader's day (YYYY-MM-DD). */
  today: string
  className?: string
}) {
  const watch = whereToWatch(raw)
  const cinema = type === 'movie' ? cinemaStatus(raw, today, watch.region === 'NO') : null
  const shown = cinema && cinema.state !== 'unknown' ? cinema : null
  const digital = type === 'movie' ? digitalRelease(raw, today) : null
  const digitalShown = digital?.date ? digital : null
  if (!shown && !digitalShown && !watch.answered) return null
  return (
    <div className={cx('flex min-w-0 flex-col gap-3', className)} data-testid="title-watch-facts">
      {shown && (
        <section className="flex flex-col gap-1">
          <SectionLabel>Cinema in Norway</SectionLabel>
          <p data-state={shown.state} className={cx('text-meta', shown.state === 'now' || shown.state === 'upcoming' ? 'font-medium text-fg' : 'text-fg-2')}>
            {cinemaWords(shown)}
          </p>
        </section>
      )}
      {digitalShown && (
        <section className="flex flex-col gap-1" data-testid="title-digital-release">
          <SectionLabel>Digital release in Norway</SectionLabel>
          <p data-state={digitalShown.state} className={cx('text-meta', digitalShown.state === 'upcoming' ? 'font-medium text-fg' : 'text-fg-2')}>
            {digitalWords(digitalShown)}
          </p>
        </section>
      )}
      {watch.answered && <WhereToWatchPart watch={watch} url={isTmdbId(id) ? tmdbWatchUrl(type, id, watch.region ?? 'NO') : null} />}
    </div>
  )
}

function WhereToWatchPart({ watch, url }: { watch: WhereToWatch; url: string | null }) {
  const prices = pricesNote(watch)
  const norway = watch.region === 'NO'
  return (
    <section className="flex flex-col gap-1.5">
      <SectionLabel>Where to watch in Norway</SectionLabel>
      {!norway && <p className="text-meta text-fg-2">Not streaming in Norway yet</p>}
      {/* Another country's services only under its own title: never read as Norway's. */}
      {!norway && watch.region && <SectionLabel className="mt-1">Where to watch ({watch.region})</SectionLabel>}
      {watch.groups.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {watch.groups.map(g => (
            <li key={g.way} className="flex min-w-0 items-start gap-2">
              <span className="w-[5.75rem] shrink-0 pt-0.5 text-meta text-fg-muted">{WATCH_WAYS.find(w => w.way === g.way)?.label}</span>
              <span className="flex min-w-0 flex-1 flex-wrap gap-1">
                {g.services.map(s => <ServiceLabel key={s.id} name={s.name} logoPath={s.logoPath} />)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="flex flex-wrap items-center gap-x-1.5 text-micro text-fg-faint">
        <span>{prices && `${prices} · `}{JUSTWATCH_CREDIT}</span>
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            title="Offers: where to watch it, on TMDB (JustWatch's links to each service; opens a new tab)"
            aria-label="Offers: where to watch it, on TMDB (JustWatch's links to each service; opens a new tab)"
            className="inline-flex items-center gap-0.5 font-semibold text-accent-600 hover:text-accent-700">
            Offers<ExternalLink aria-hidden className="h-3 w-3" />
          </a>
        )}
      </p>
    </section>
  )
}

/** A service as a plain label: its TMDB logo (a checked path on TMDB's image host) and its name. */
function ServiceLabel({ name, logoPath }: { name: string; logoPath: string | null }) {
  return (
    <span className="chip py-0.5">
      {logoPath && <img src={posterUrl(logoPath, 'w92')} alt="" loading="lazy" decoding="async" className="-ml-1 h-4 w-4 shrink-0 rounded-sm object-cover" />}
      <Truncate className="min-w-0">{name}</Truncate>
    </span>
  )
}
