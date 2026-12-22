// The match popup's reading of ESPN's match summary (docs/integrations/espn.md,
// "The match summary"): the match, the crowd, both line-ups with each player's
// card and substitution, the team statistics, and the goals and red cards by
// minute. Pure, like footballModel: takes `unknown`, turns anything odd into
// "nothing", and cuts every list and text to a length. Checked by
// scripts/verify-football-match.cjs against real answers in scripts/fixtures/espn/.
//
// Its code loads with the first match that is read (espnApi.fetchMatch), not
// with the Football page: the page's first download doesn't carry it.
import { arr, cut, matchOf, MAX_PLACE, num, obj, str, type FbMatch, type MatchState, type Obj } from './footballModel'

// ── Our shapes ──────────────────────────────────────────────────────────────

export interface FbLineupPlayer {
  name:     string
  number:   string | null
  position: string | null
  /** The card the player was shown; a red one wins over a yellow. */
  card:     'yellow' | 'red' | null
  /** A substitute who came on: the minute ("68'"), '' when ESPN gives none. Null: didn't come on. */
  on:       string | null
  /** A starter who went off: the minute, '' when ESPN gives none. Null: wasn't taken off. */
  off:      string | null
}

export interface FbLineup {
  side:      'home' | 'away'
  formation: string | null
  starters:  FbLineupPlayer[]
  bench:     FbLineupPlayer[]
}

export type FbStatKey = 'possession' | 'shots' | 'onTarget' | 'corners' | 'fouls' | 'yellowCards' | 'redCards'

/** One line of the comparison: home's number, what it counts, away's number. Possession is in per cent. */
export interface FbStat { key: FbStatKey; label: string; home: number; away: number }

export interface FbMatchEvent {
  kind:   'goal' | 'penalty' | 'own goal' | 'red card'
  /** "29'", "90'+7'"; '' when ESPN gives none. */
  minute: string
  player: string
  teamId: string
}

export interface FbMatchDetail {
  match:      FbMatch
  attendance: number | null
  lineups:    FbLineup[]
  /** In the order shown; empty before kick-off and for a match ESPN keeps no statistics for. */
  stats:      FbStat[]
  /** Goals and red cards, in the order ESPN lists them (by minute). */
  events:     FbMatchEvent[]
}

// ── Limits: ESPN's answer is input ──────────────────────────────────────────

/** A side's whole list (a matchday squad is 20–23). */
const MAX_PLAYERS = 40
const MAX_EVENTS = 40
const MAX_NAME = 60
/** No real match reaches these; a larger number is an odd answer, not a statistic. */
const MAX_COUNT = 199
const MAX_CROWD = 250_000

/** "29'", "90'+7'" — nothing else is a minute. */
const minuteOf = (clock: unknown): string => {
  const s = str(obj(clock)?.displayValue)
  return s && /^\d{1,3}'(\+\d{1,2}')?$/.test(s) ? s : ''
}

// ── Team statistics ─────────────────────────────────────────────────────────

/** ESPN's statistic name → our line, in the order shown. The other names (saves, passes, tackles …) are left. */
const STATS: ReadonlyArray<readonly [FbStatKey, string, string]> = [
  ['possession', 'possessionPct', 'Possession'],
  ['shots', 'totalShots', 'Shots'],
  ['onTarget', 'shotsOnTarget', 'On target'],
  ['corners', 'wonCorners', 'Corners'],
  ['fouls', 'foulsCommitted', 'Fouls'],
  ['yellowCards', 'yellowCards', 'Yellow cards'],
  ['redCards', 'redCards', 'Red cards'],
]

/**
 * `boxscore.teams[].statistics[]` as the comparison's lines. Only for a match being played or played:
 * before kick-off the same list holds the teams' SEASON totals (goalDifference, totalGoals …), which are
 * not this match's. A line needs both sides' numbers; a match with nothing counted has no lines at all.
 */
function statsOf(boxscore: unknown, state: MatchState): FbStat[] {
  if (state !== 'in' && state !== 'post') return []
  const teams = arr(obj(boxscore)?.teams).slice(0, 4).map(obj)
  const numbersOf = (where: 'home' | 'away') => {
    const out = new Map<string, number>()
    for (const s of arr(teams.find(t => t?.homeAway === where)?.statistics).slice(0, 80).map(obj)) {
      const name = str(s?.name)
      const value = num(s?.displayValue)
      if (name && value != null && value >= 0 && !out.has(name)) out.set(name, value)
    }
    return out
  }
  const home = numbersOf('home')
  const away = numbersOf('away')
  const rows: FbStat[] = []
  for (const [key, name, label] of STATS) {
    const h = home.get(name)
    const a = away.get(name)
    if (h == null || a == null) continue
    if (key === 'possession') {
      // Two shares of one ball ("51.4" + "48.6"): each is 0–100, and a pair that doesn't add up isn't a
      // possession. The rounded share is a bar's width, so it stays 0–100 whatever came in ("100.6" + "0").
      if (h > 100 || a > 100 || Math.abs(h + a - 100) > 1) continue
      const home = Math.min(100, Math.max(0, Math.round(h)))
      rows.push({ key, label, home, away: 100 - home })
    } else if (Number.isInteger(h) && Number.isInteger(a) && h <= MAX_COUNT && a <= MAX_COUNT) {
      // Most matches have no red card: the line shows only when one was shown.
      if (key === 'redCards' && h + a === 0) continue
      rows.push({ key, label, home: h, away: a })
    }
  }
  // Counted zeros on every line with no possession: ESPN keeps no statistics for this match.
  return rows.some(r => r.home + r.away > 0) ? rows : []
}

// ── Goals and red cards ─────────────────────────────────────────────────────

/**
 * The summary header's `details[]`: goals and red cards (a yellow card isn't listed there). The player is
 * `participants[0].athlete` — a scoreboard's `athletesInvolved` doesn't exist in a summary.
 */
function eventsOf(details: unknown): FbMatchEvent[] {
  const out: FbMatchEvent[] = []
  for (const d of arr(details).slice(0, MAX_EVENTS).map(obj)) {
    if (!d) continue
    const kind: FbMatchEvent['kind'] | null = d.scoringPlay === true
      ? (d.ownGoal === true ? 'own goal' : d.penaltyKick === true ? 'penalty' : 'goal')
      : d.redCard === true ? 'red card' : null
    if (!kind) continue
    const teamId = str(obj(d.team)?.id)
    out.push({
      kind,
      minute: minuteOf(d.clock),
      player: cut(str(obj(obj(arr(d.participants)[0])?.athlete)?.displayName), MAX_NAME) ?? '',
      teamId: teamId && /^\d{1,12}$/.test(teamId) ? teamId : '',
    })
  }
  return out
}

// ── Line-ups ────────────────────────────────────────────────────────────────

/**
 * One name on a team sheet. Its card and substitution come from the player's own `plays[]` (absent before
 * kick-off and for a player nothing happened to): a starter's substitution is going off, a substitute's is
 * coming on. `subbedIn` / `subbedOut` are left — a boolean after kick-off, `{ didSub: false }` before.
 */
function playerOf(p: Obj): FbLineupPlayer | null {
  const name = cut(str(obj(p.athlete)?.displayName), MAX_NAME)
  if (!name) return null
  const plays = arr(p.plays).slice(0, 12).map(obj)
  const sub = plays.find(x => x?.substitution === true)
  const starter = p.starter === true
  const number = str(p.jersey)
  return {
    name,
    number: number && /^\d{1,3}$/.test(number) ? number : null,
    position: cut(str(obj(p.position)?.abbreviation), 8),
    card: plays.some(x => x?.redCard === true) ? 'red' : plays.some(x => x?.yellowCard === true) ? 'yellow' : null,
    on: sub && !starter ? minuteOf(sub.clock) : null,
    off: sub && starter ? minuteOf(sub.clock) : null,
  }
}

/** `rosters[]`: one line-up per side, the first ESPN gives. A side with no names yet (not announced) is left out. */
function lineupsOf(rosters: unknown): FbLineup[] {
  const out: FbLineup[] = []
  for (const r of arr(rosters).slice(0, 4).map(obj)) {
    const side = r?.homeAway === 'home' || r?.homeAway === 'away' ? r.homeAway : null
    if (!r || !side || out.some(l => l.side === side)) continue
    const starters: FbLineupPlayer[] = []
    const bench: FbLineupPlayer[] = []
    for (const raw of arr(r.roster).slice(0, MAX_PLAYERS).map(obj)) {
      const player = raw && playerOf(raw)
      if (player) (raw.starter === true ? starters : bench).push(player)
    }
    if (!starters.length && !bench.length) continue
    const formation = str(r.formation)
    out.push({ side, formation: formation && /^\d(-\d){1,5}$/.test(formation) ? formation : null, starters, bench })
  }
  return out
}

// ── The summary ─────────────────────────────────────────────────────────────

export function parseMatchDetail(raw: unknown, leagueHint: { slug: string; name: string } | null = null): FbMatchDetail | null {
  const d = obj(raw)
  const header = obj(d?.header)
  const match = matchOf(header ? { ...header, competitions: arr(header.competitions), league: header.league } : null, leagueHint)
  if (!d || !match) return null
  const info = obj(d.gameInfo)
  const venue = obj(info?.venue)
  if (!match.venue && venue) {
    match.venue = cut(str(venue.fullName), MAX_PLACE)
    match.city = cut(str(obj(venue.address)?.city), MAX_PLACE)
  }
  // 0 is "unknown" in ESPN's answer, not an empty stadium.
  const crowd = num(info?.attendance)
  return {
    match,
    attendance: crowd != null && Number.isInteger(crowd) && crowd > 0 && crowd <= MAX_CROWD ? crowd : null,
    lineups: lineupsOf(d.rosters),
    stats: statsOf(d.boxscore, match.state),
    events: eventsOf(obj(arr(header?.competitions)[0])?.details),
  }
}
