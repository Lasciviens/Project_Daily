import { Fragment, useState, type ReactNode } from 'react'
import { Play } from 'lucide-react'
import { SectionLabel, Truncate } from '../../../shared/ui'
import type { TMDBMovieFull, TMDBTVFull, TMDBCastMember } from '../types'
import { formatDate } from '../../../shared/utils/dateFormat'
import { todayStr } from '../../../shared/utils/dateUtils'
import { languageName } from '../discoverModel'
import { PagedStrip } from '../../../shared/ui/ScrollPager'
import { newestTrailer, nextEpisodeToAir, nextEpisodeWords } from '../titleFacts'
import { PersonFace } from './PersonFace'
import { TrailerFrame } from './TrailerFrame'
import { TitleWatchFacts } from './TitleWatchFacts'
import { formatDurationMinutes } from '../../../shared/utils/formatDuration'
import { num } from '../../../shared/utils/number'

const formatRuntime = formatDurationMinutes

const formatMoney = (amount: number) => `$${(amount / 1_000_000).toFixed(1)}M`
const formatDay = (iso: string) =>
  formatDate(iso)

type OpenPerson = ((id: number) => void) | undefined

function CastMember({ member, onOpen }: { member: TMDBCastMember; onOpen: OpenPerson }) {
  return (
    <button type="button" title={`${member.name} — films and shows`} disabled={!onOpen} onClick={() => onOpen?.(member.id)} className="press-feedback flex w-20 shrink-0 snap-start flex-col items-center gap-1 rounded-row">
      <PersonFace path={member.profile_path} name={member.name} />
      <Truncate lines={2} className="max-w-full text-center text-micro font-medium leading-tight text-fg-2">{member.name}</Truncate>
      <Truncate className="max-w-full text-center text-micro leading-tight text-fg-muted">{member.character}</Truncate>
    </button>
  )
}

/** Names in a fact's line, each a way to that person's page. */
function PeopleNames({ people, onOpen }: { people: readonly { id: number; name: string }[]; onOpen: OpenPerson }) {
  return people.map((p, i) => (
    <Fragment key={p.id}>
      {i > 0 && ', '}
      <button type="button" title={`${p.name} — films and shows`} disabled={!onOpen} onClick={() => onOpen?.(p.id)} className="relative font-semibold text-accent-600 after:absolute after:-inset-2 after:content-[''] hover:text-accent-700">{p.name}</button>
    </Fragment>
  ))
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <p className="text-meta text-fg-2"><span className="text-fg-muted">{label} </span>{children}</p>
}

/** Read-only TMDB facts: overview, genres, dates, cast, the cinema and where to watch (TitleWatchFacts, the one answer
 *  the notification center's panel shows too), crew, the next episode, the trailer. */
export function MediaDetailInfo({ detail, isMovie, afterMeta, onOpenPerson }: { detail: TMDBMovieFull | TMDBTVFull; isMovie: boolean; afterMeta?: ReactNode; onOpenPerson?: (id: number) => void }) {
  const [showTrailer, setShowTrailer] = useState(false)
  const movie = isMovie ? (detail as TMDBMovieFull) : null
  const tv = !isMovie ? (detail as TMDBTVFull) : null

  const cast = detail.credits?.cast?.slice(0, 10) ?? []

  const directors = (movie?.credits?.crew ?? []).filter((c, i, all) => c.job === 'Director' && all.findIndex(o => o.id === c.id && o.job === 'Director') === i)
  // Only a key that can play (titleFacts' check) shows the button: the player then always has its Close.
  const trailer = newestTrailer(detail)
  const next = tv ? nextEpisodeToAir(detail) : null
  const hasBudget = (movie?.budget ?? 0) > 0
  const unreleased = !!movie?.release_date && new Date(movie.release_date) > new Date()
  const language = languageName(detail.original_language)
  // Other spoken languages, by their English name (the original one first, above).
  const spoken = (detail.spoken_languages ?? [])
    .filter(l => l.iso_639_1 !== detail.original_language)
    .map(l => l.english_name || languageName(l.iso_639_1))
    .filter(Boolean)
  const hasFacts = directors.length > 0 || hasBudget || tv?.created_by?.length || tv?.networks?.length || next || trailer

  return (
    <div className="flex flex-col gap-4">
      {(detail.overview || detail.tagline) && (
        <div>
          {detail.overview && <p className="text-body leading-relaxed text-fg-2">{detail.overview}</p>}
          {detail.tagline && <p className="mt-1 text-meta italic text-fg-muted">{detail.tagline}</p>}
        </div>
      )}

      {detail.genres?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {detail.genres.map(g => <span key={g.id} className="chip">{g.name}</span>)}
        </div>
      )}

      <div className="flex flex-wrap gap-x-3 gap-y-1 text-meta text-fg-muted tabular-nums">
        {movie?.release_date && (
          <span className={unreleased ? 'font-medium text-accent-600' : ''}>
            {unreleased ? 'Releases ' : 'Released '}{formatDay(movie.release_date)}
          </span>
        )}
        {tv?.first_air_date && <span>First aired {formatDay(tv.first_air_date)}</span>}
        {movie?.runtime ? <span title="Running time">Runtime {formatRuntime(movie.runtime)}</span> : null}
        {language && (
          <span>
            Original language {language}{spoken.length ? ` · also ${spoken.slice(0, 3).join(', ')}${spoken.length > 3 ? ` +${spoken.length - 3}` : ''}` : ''}
          </span>
        )}
        {tv?.number_of_seasons && (
          <span>{tv.number_of_seasons} season{tv.number_of_seasons !== 1 ? 's' : ''} · {tv.number_of_episodes} episodes</span>
        )}
        {detail.vote_average > 0 && (
          <span title={`Average rating from ${detail.vote_count ? num(detail.vote_count) : 'TMDB'} TMDB users, out of 10`}>
            TMDB users ★ {detail.vote_average.toFixed(1)}/10
          </span>
        )}
      </div>

      {afterMeta}

      {cast.length > 0 && (
        <div>
          <SectionLabel className="mb-2">Cast</SectionLabel>
          <PagedStrip noun="cast" className="snap-x-mandatory flex gap-3 pb-1">
            {cast.map(m => <CastMember key={m.id} member={m} onOpen={onOpenPerson} />)}
          </PagedStrip>
        </div>
      )}

      <TitleWatchFacts raw={detail} type={isMovie ? 'movie' : 'tv'} id={detail.id} today={todayStr()} />

      {hasFacts && (
        <div className="flex flex-col gap-1">
          {directors.length > 0 && <Fact label={directors.length === 1 ? 'Director' : 'Directors'}><PeopleNames people={directors} onOpen={onOpenPerson} /></Fact>}
          {hasBudget && (
            <Fact label="Budget">
              {formatMoney(movie!.budget!)}
              {(movie!.revenue ?? 0) > 0 && <><span className="text-fg-faint"> · </span><span className="text-fg-muted">Revenue </span>{formatMoney(movie!.revenue!)}</>}
            </Fact>
          )}
          {tv?.created_by?.length ? <Fact label="Created by"><PeopleNames people={tv.created_by} onOpen={onOpenPerson} /></Fact> : null}
          {tv?.networks?.length ? <Fact label="Network">{tv.networks.map(n => n.name).join(', ')}</Fact> : null}
          {next && <p className="text-meta font-medium text-accent-600">Next: {nextEpisodeWords(next)}</p>}
          {trailer && !showTrailer && (
            <button
              type="button"
              onClick={() => setShowTrailer(true)}
              title="Watch trailer: play it here"
              className="flex w-fit items-center gap-1.5 py-1 text-meta font-semibold text-accent-600 hover:text-accent-700"
            >
              <Play aria-hidden className="h-3.5 w-3.5" /> Watch trailer
            </button>
          )}
        </div>
      )}

      {showTrailer && trailer && <TrailerFrame videoKey={trailer.key} onClose={() => setShowTrailer(false)} />}
    </div>
  )
}
