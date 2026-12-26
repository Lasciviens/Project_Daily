// Football's popups (useEntityModal kinds, docs/features/football.md): "+ Follow",
// a club, a player, a match. Each loads its own data by id from ESPN (cached) and
// renders inside an ErrorBoundary — ESPN's shapes aren't guaranteed.
import { useState, type ReactNode } from 'react'
import { PlannedChip } from '../../items/components/LinkedPlanChips'
import { useOpenPlan } from '../../items/usePlanThis'
import { Disclosure, DisclosureButton, DisclosurePanel } from '@headlessui/react'
import { ArrowDown, ArrowUp, CalendarCheck, CalendarPlus, ChevronDown, ExternalLink, Search } from 'lucide-react'
import type { EntityModalProps } from '../../../shared/modals/types'
import { EntityModalPending, useEntityModal } from '../../../shared/modals'
import { ModalShell } from '../../../shared/modals/ModalShell'
import { ErrorBoundary } from '../../../shared/components/ErrorBoundary'
import { useDebouncedValue } from '../../../shared/hooks/useDebouncedValue'
import { Button, MetaLine, SectionLabel, SkeletonText, TonePill, Truncate, cx, type Tone } from '../../../shared/ui'
import { formatDate, formatWeekdayDate } from '../../../shared/utils/dateFormat'
import { isLeagueSlug, isTeamId } from '../api/espnApi'
import { osloParts, outcomeFor, squadGroups, type FbSearchHit, type FbSide } from '../footballModel'
import type { FbLineup, FbLineupPlayer, FbMatchEvent } from '../footballMatchDetail'
import { isFollowed, isWideNumber, scoreText, SUGGESTIONS } from '../footballView'
import {
  useFollow, useFollows, useFootballSearch, useMatchDetail, usePlanIt, usePlannedTasks, usePlans, useRoster,
  useTeamInfo, useTeamResults,
} from '../hooks/useFootball'
import type { NewFollowInput } from '../types'
import { TeamFixtures } from '../components/TeamFixtures'
import { FavouriteToggle } from '../components/FavouriteToggle'
import { MatchStats } from '../components/MatchStats'
import { SubscribeToggle } from '../components/SubscribeToggle'
import { TeamLogo } from '../components/TeamLogo'

// ─── football-follow ─────────────────────────────────────────────────────────

const followOf = (h: FbSearchHit): NewFollowInput | null => {
  if (h.kind === 'team') return isTeamId(h.ref) ? { kind: 'team', ref: h.ref, name: h.name, logo: h.logo, league: h.league && isLeagueSlug(h.league) ? h.league : null } : null
  return isLeagueSlug(h.ref) ? { kind: 'league', ref: h.ref, name: h.name, logo: h.logo, league: h.ref } : null
}

/** "+ Follow": search ESPN for a team or a tournament (a team opens its club); before anything is typed, the suggestions. */
export function FootballFollowModal({ onClose }: EntityModalProps<'football-follow'>) {
  const modal = useEntityModal()
  const [text, setText] = useState('')
  const query = useDebouncedValue(text.trim(), 300)
  const search = useFootballSearch(query)
  const follows = useFollows().data ?? []
  const follow = useFollow()
  const searching = query.length >= 2
  const hits: NewFollowInput[] = searching ? (search.data ?? []).map(followOf).filter((x): x is NewFollowInput => !!x) : [...SUGGESTIONS]
  const subtitle = (h: NewFollowInput) => (searching ? search.data?.find(x => x.ref === h.ref && x.kind === h.kind)?.subtitle : null) ?? (h.kind === 'team' ? 'Team' : 'Tournament')

  return (
    <ModalShell onClose={onClose} title="Follow a team or tournament" size="md">
      <div className="flex flex-col gap-3">
        <label className="relative block max-w-md">
          <span className="sr-only">Search teams and tournaments</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint" />
          <input
            autoFocus value={text} onChange={e => setText(e.target.value)} maxLength={60}
            placeholder="Galatasaray, Premier League, Euro…" className="input pl-9"
          />
        </label>
        <SectionLabel>{searching ? 'Results' : 'Suggestions'}</SectionLabel>
        {searching && search.isLoading ? <SkeletonText lines={4} />
          : searching && search.isError ? <p className="text-body text-fg-muted">ESPN didn't answer. <button type="button" className="font-semibold text-accent-600" onClick={() => { void search.refetch() }}>Try again</button></p>
          : hits.length === 0 ? <p className="text-body text-fg-muted">No team or tournament called "{query}".</p>
          : (
            <ul className="-mx-1 flex flex-col">
              {hits.map(h => {
                const already = isFollowed(follows, h.kind, h.ref)
                const label = (
                  <>
                    <TeamLogo src={h.logo} kind={h.kind} size={24} />
                    <span className="min-w-0 flex-1">
                      <Truncate className="text-body font-medium text-fg">{h.name}</Truncate>
                      <Truncate className="text-meta text-fg-muted">{subtitle(h)}</Truncate>
                    </span>
                  </>
                )
                return (
                  <li key={`${h.kind}:${h.ref}`} className="flex items-center gap-2 py-0.5">
                    {/* A team opens its club — its fixtures, Plan it — followed or not (owner, 25.10.2026). */}
                    {h.kind === 'team' ? (
                      <button type="button" className="row row-interactive min-w-0 flex-1 gap-2.5 text-left"
                        onClick={() => modal.open({ kind: 'football-team', teamId: h.ref, league: h.league ?? undefined })}>
                        {label}
                      </button>
                    ) : <span className="row min-w-0 flex-1 gap-2.5">{label}</span>}
                    {already ? <span className="shrink-0 text-meta text-fg-muted">Following</span> : (
                      <Button
                        size="sm" className="!min-h-[36px]" loading={follow.isPending && follow.variables?.input.ref === h.ref}
                        disabled={follow.isPending}
                        onClick={() => follow.mutate({ input: h, sortOrder: follows.length })}
                      >
                        Follow
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
      </div>
    </ModalShell>
  )
}

// ─── football-team ───────────────────────────────────────────────────────────

const OUTCOME_TONE: Record<'W' | 'D' | 'L', Tone> = { W: 'success', D: 'neutral', L: 'danger' }

/** A club: where it stands, its form, its coming matches (each with Plan it) and its squad by position. */
export function FootballTeamModal({ request, onClose }: EntityModalProps<'football-team'>) {
  const { teamId } = request
  // The club comes from its schedule (every competition); a squad needs a real league — the club's own, else the one it was opened with.
  const infoQ = useTeamInfo(teamId)
  const info = infoQ.data
  if (!info) {
    if (infoQ.isSuccess) return <ModalShell onClose={onClose} title="Can't open this club"><p className="text-body text-fg-2">ESPN has no page for this club.</p></ModalShell>
    return <EntityModalPending query={infoQ} what="club" onClose={onClose} />
  }
  return (
    <ModalShell
      onClose={onClose}
      title={<span className="flex min-w-0 items-center gap-2.5"><TeamLogo src={info.logo} size={28} /><Truncate>{info.name}</Truncate></span>}
      subtitle={<MetaLine items={[info.standing, info.record && `W-D-L ${info.record}`]} as="span" />}
      size="md"
    >
      <ErrorBoundary label="Club" action="football_team">
        <TeamBody teamId={teamId} name={info.name} logo={info.logo} squadLeague={info.defaultLeague ?? (request.league !== 'all' ? request.league ?? null : null)} espnUrl={info.espnUrl} />
      </ErrorBoundary>
    </ModalShell>
  )
}

function TeamBody({ teamId, name, logo, squadLeague, espnUrl }: { teamId: string; name: string; logo: string | null; squadLeague: string | null; espnUrl: string | null }) {
  const modal = useEntityModal()
  const followsQ = useFollows()
  const follows = followsQ.data ?? []
  const mine = follows.find(f => f.kind === 'team' && f.ref === teamId)
  const follow = useFollow()
  const results = useTeamResults(teamId)
  const roster = useRoster(squadLeague, teamId)
  const form = (results.data ?? []).filter(m => outcomeFor(m, teamId)).slice(0, 5)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {mine ? <><SubscribeToggle follow={mine} /><FavouriteToggle follow={mine} chip /></> : (
          <Button size="sm" loading={follow.isPending} onClick={() => follow.mutate({ input: { kind: 'team', ref: teamId, name, logo, league: squadLeague }, sortOrder: follows.length })}>
            Follow
          </Button>
        )}
        {espnUrl && (
          <a href={espnUrl} target="_blank" rel="noreferrer noopener" className="btn btn-ghost btn-sm">
            <ExternalLink aria-hidden className="h-4 w-4" />On ESPN
          </a>
        )}
      </div>

      {form.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <SectionLabel>Form</SectionLabel>
          <div className="flex gap-1.5">
            {[...form].reverse().map(m => {
              const o = outcomeFor(m, teamId)!
              return (
                <button key={m.id} type="button" onClick={() => m.league && modal.open({ kind: 'football-match', eventId: m.id, league: m.league.slug })}
                  aria-label={`${o === 'W' ? 'Won' : o === 'L' ? 'Lost' : 'Drew'} ${m.home.team.short} ${scoreText(m)} ${m.away.team.short}`}>
                  <TonePill tone={OUTCOME_TONE[o]} className="w-7 justify-center">{o}</TonePill>
                </button>
              )
            })}
          </div>
        </section>
      )}

      <TeamFixtures teamId={teamId} />

      <section className="flex flex-col gap-2">
        <SectionLabel>Squad</SectionLabel>
        {roster.isLoading ? <SkeletonText lines={6} />
          : roster.isError ? <p className="text-body text-fg-muted">The squad couldn't be read from ESPN.</p>
          : !roster.data?.length ? <p className="text-body text-fg-muted">ESPN has no squad for this club.</p>
          : squadGroups(roster.data).map(g => (
            <div key={g.group} className="flex flex-col">
              <h3 className="px-1 text-meta font-semibold text-fg-muted">{g.group}</h3>
              <ul className="-mx-1 flex flex-col">
                {g.players.map(p => (
                  <li key={p.id}>
                    <button type="button" className="row row-interactive w-full gap-2.5 text-left"
                      onClick={() => squadLeague && modal.open({ kind: 'football-player', teamId, league: squadLeague, playerId: p.id })}>
                      <span className="w-6 shrink-0 text-right text-meta tabular-nums text-fg-muted">{p.number ?? ''}</span>
                      <Truncate className="min-w-0 flex-1 text-body font-medium text-fg">{p.name}</Truncate>
                      {p.flag && <img src={p.flag} alt="" aria-hidden loading="lazy" referrerPolicy="no-referrer" className="h-3 w-[18px] shrink-0 rounded-[2px] object-cover" />}
                      {p.age != null && <span className="w-7 shrink-0 text-right text-meta tabular-nums text-fg-muted">{p.age}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
      </section>
    </div>
  )
}

// ─── football-player ─────────────────────────────────────────────────────────

export function FootballPlayerModal({ request, onClose }: EntityModalProps<'football-player'>) {
  const roster = useRoster(request.league, request.teamId)
  const p = roster.data?.find(x => x.id === request.playerId)
  if (!p) {
    if (roster.isSuccess) return <ModalShell onClose={onClose} title="Can't open this player"><p className="text-body text-fg-2">This player is no longer in the squad.</p></ModalShell>
    return <EntityModalPending query={roster} what="player" size="sm" onClose={onClose} />
  }
  const facts: [string, ReactNode][] = [
    ['Number', p.number],
    ['Position', p.position],
    ['Age', p.age != null ? (p.born ? `${p.age} · born ${formatDate(p.born)}` : p.age) : null],
    ['Nationality', p.nationality && (
      <span className="inline-flex items-center gap-1.5">
        {p.flag && <img src={p.flag} alt="" aria-hidden referrerPolicy="no-referrer" className="h-3 w-[18px] rounded-[2px] object-cover" />}
        {p.nationality}
      </span>
    )],
    ['Height', p.heightCm != null ? `${p.heightCm} cm` : null],
    ['Weight', p.weightKg != null ? `${p.weightKg} kg` : null],
  ]
  return (
    <ModalShell onClose={onClose} title={p.name} subtitle={p.group === 'Others' ? undefined : p.group.replace(/s$/, '')} size="sm">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
        {facts.filter(([, v]) => v != null && v !== '').map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-meta text-fg-muted">{k}</dt>
            <dd className="text-body tabular-nums text-fg">{v}</dd>
          </div>
        ))}
      </dl>
    </ModalShell>
  )
}

// ─── football-match ──────────────────────────────────────────────────────────

/** A match: the score or kick-off, goals and red cards, the stadium, the team statistics, the line-ups — and Plan it. */
export function FootballMatchModal({ request, onClose }: EntityModalProps<'football-match'>) {
  const q = useMatchDetail(request.league, request.eventId)
  const modal = useEntityModal()
  const planIt = usePlanIt()
  const taskId = usePlannedTasks().get(request.eventId)
  // Its record (163): while its plan is open, the reverse chip "Planned 28.11.2026" (the plan's own day) opens it.
  const planId = usePlans().data?.find(p => p.event_id === request.eventId && p.task_id)?.id ?? null
  const openPlan = useOpenPlan('football', planId)
  const d = q.data
  if (!d) {
    if (q.isSuccess) return <ModalShell onClose={onClose} title="Can't open this match"><p className="text-body text-fg-2">ESPN has no details for this match.</p></ModalShell>
    return <EntityModalPending query={q} what="match" onClose={onClose} />
  }
  const m = d.match
  // An answer kept on this device from before the statistics and events were read has neither list.
  const stats = d.stats ?? []
  const events = d.events ?? []
  const { date, time } = osloParts(m.kickoff)
  const footer = taskId ? (openPlan.data ? <PlannedChip kind="football" id={planId} /> : (
    <Button icon={<CalendarCheck />} onClick={() => modal.open({ kind: 'task', id: taskId })} tip="Planned — open it in your day">Planned</Button>
  )) : m.state === 'pre' && m.league ? (
    <Button variant="primary" icon={<CalendarPlus />} onClick={() => { void planIt(m) }}>Plan it</Button>
  ) : undefined
  return (
    <ModalShell
      onClose={onClose}
      title={`${m.home.team.short} – ${m.away.team.short}`}
      subtitle={<MetaLine items={[m.league?.name, m.round]} as="span" />}
      size="md"
      footer={footer && <div className="flex justify-end">{footer}</div>}
    >
      <ErrorBoundary label="Match" action="football_match">
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
            <TeamSide side={m.home} league={m.league?.slug} />
            <div className="flex flex-col items-center text-center">
              {scoreText(m)
                ? <span className={cx('text-kpi tabular-nums', m.state === 'in' ? 'text-success' : 'text-fg')}>{scoreText(m)}</span>
                : <span className="text-head tabular-nums text-fg">{m.timeValid ? time : '–'}</span>}
              <span className="text-meta text-fg-muted">
                {m.state === 'in' ? <span className="text-success">{m.clock || 'Live'}</span>
                  : m.state === 'post' ? 'Full time'
                  : m.state === 'postponed' ? 'Postponed'
                  : m.state === 'canceled' ? 'Cancelled'
                  : m.timeValid ? formatWeekdayDate(date) : `${formatWeekdayDate(date)} · time not set`}
              </span>
            </div>
            <TeamSide side={m.away} league={m.league?.slug} />
          </div>

          {events.length > 0 && <Events events={events} homeId={m.home.team.id} />}

          <MetaLine className="text-meta text-fg-muted" items={[
            m.venue && (m.city ? `${m.venue}, ${m.city}` : m.venue),
            d.attendance && `${d.attendance.toLocaleString('en-GB')} watching`,
          ]} />

          {stats.length > 0 && <MatchStats stats={stats} home={m.home.team.name} away={m.away.team.name} />}

          {d.lineups.length > 0 ? (
            <div className="grid grid-cols-2 gap-3">
              {(['home', 'away'] as const).map(s => {
                const l = d.lineups.find(x => x.side === s)
                return l ? <Lineup key={s} lineup={l} /> : <div key={s} />
              })}
            </div>
          ) : null}
        </div>
      </ErrorBoundary>
    </ModalShell>
  )
}

function TeamSide({ side, league }: { side: FbSide; league: string | undefined }) {
  const modal = useEntityModal()
  return (
    <button type="button" onClick={() => modal.open({ kind: 'football-team', teamId: side.team.id, league })}
      className="flex min-w-0 flex-col items-center gap-1.5 rounded-row p-1 text-center hover:bg-surface-hover">
      <TeamLogo src={side.team.logo} size={44} />
      <Truncate className={cx('max-w-full text-body text-fg', side.winner ? 'font-semibold' : 'font-medium')}>{side.team.name}</Truncate>
    </button>
  )
}

/** A card's colours: the theme's yellow (the `star` tone) or red, with the ink that reads on each in both themes. */
const CARD_FILL = { yellow: 'bg-star text-ink-950', red: 'bg-danger text-on-danger' } as const
const CARD_NAME = { yellow: 'Yellow card', red: 'Red card' } as const

/** A booking as the card itself: a small yellow or red rectangle, named for a screen reader. */
function CardMark({ card, className }: { card: 'yellow' | 'red'; className?: string }) {
  return <span role="img" aria-label={CARD_NAME[card]} data-card={card} className={cx('h-3 w-2 shrink-0 rounded-[2px]', CARD_FILL[card], className)} />
}

/** Goals and red cards by minute: the home side's from the left, the away side's from the right. */
function Events({ events, homeId }: { events: readonly FbMatchEvent[]; homeId: string }) {
  return (
    <ul className="flex flex-col gap-1">
      {events.map((e, i) => {
        const red = e.kind === 'red card'
        return (
          <li key={i} className={cx('flex items-baseline gap-2 text-body', e.teamId === homeId ? 'justify-start' : 'flex-row-reverse text-right')}>
            <span className="min-w-[3.25em] shrink-0 tabular-nums text-fg-muted">{e.minute}</span>
            {red && <CardMark card="red" className="self-center" />}
            <Truncate className="min-w-0 text-fg">
              {e.player || (red ? 'Red card' : 'Goal')}{e.kind === 'penalty' ? ' (pen)' : e.kind === 'own goal' ? ' (own goal)' : ''}
            </Truncate>
          </li>
        )
      })}
    </ul>
  )
}

function Lineup({ lineup }: { lineup: FbLineup }) {
  // A name keeps the whole width it had before the marks existed (owner review, 22.12.2026: a name that could
  // be read must stay readable). So the marks sit in the shirt number's own box: a booked player's number is
  // drawn on his card, and a substitution's arrow stands in the box's free left end — down for a starter who
  // went off, up for a substitute who came on. The minute shares the name's line only in a wide column, and
  // only when both fit: the two wrap, the line is one row high, so a minute that doesn't fit is out of sight.
  // That needs the `lh` unit (Safari 16.4); a browser without it never shows the minute (the arrow still says
  // it aloud), so the name is one line there too — never a minute wrapped onto a second, visible one.
  // The box holds two digits. A three-digit number (rare; the parser lets it through) gets a box of its own
  // width in its row — with the arrow's room beside it — so the arrow, the card and the name never touch and
  // the card never breaks onto a second line; only that row's name starts further right.
  const person = (p: FbLineupPlayer, i: number) => {
    const minute = p.off ?? p.on
    const Arrow = p.off != null ? ArrowDown : ArrowUp
    const wide = isWideNumber(p.number)
    return (
      <li key={i} className="flex items-baseline gap-2 text-body">
        <span className={cx('relative shrink-0 text-right tabular-nums text-fg-muted', wide ? cx('whitespace-nowrap', minute != null && 'pl-2') : 'w-6')}>
          {minute != null && (
            <Arrow role="img" aria-label={`${p.off != null ? 'Went off' : 'Came on'} ${minute}`.trim()}
              className={cx('absolute -left-1.5 top-1/2 h-3 w-3 -translate-y-1/2', p.off != null ? 'text-danger' : 'text-success')} />
          )}
          {!p.card ? p.number ?? ''
            : p.number ? <span data-card={p.card} className={cx('rounded-[3px] px-0.5', CARD_FILL[p.card])}>{p.number}<span className="sr-only">, {CARD_NAME[p.card]}</span></span>
            : <CardMark card={p.card} className="inline-block align-middle" />}
        </span>
        {minute ? (
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 overflow-hidden supports-[height:1lh]:h-[1lh]">
            <Truncate className="min-w-0 max-w-full text-fg">{p.name}</Truncate>
            <span aria-hidden className="hidden text-meta tabular-nums text-fg-muted supports-[height:1lh]:@[13rem]:inline">{minute}</span>
          </span>
        ) : <Truncate className="min-w-0 text-fg">{p.name}</Truncate>}
      </li>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-1 @container">
      <SectionLabel>{lineup.formation ?? 'Line-up'}</SectionLabel>
      <ul className="flex flex-col gap-0.5">{lineup.starters.map(person)}</ul>
      {lineup.bench.length > 0 && (
        <Disclosure>
          <DisclosureButton className="group mt-1 flex items-center gap-1 self-start text-meta font-semibold text-fg-muted hover:text-fg">
            Bench · {lineup.bench.length}
            <ChevronDown aria-hidden className="h-3.5 w-3.5 transition-transform group-data-[open]:rotate-180" />
          </DisclosureButton>
          <DisclosurePanel as="ul" className="flex flex-col gap-0.5">{lineup.bench.map(person)}</DisclosurePanel>
        </Disclosure>
      )}
    </div>
  )
}

