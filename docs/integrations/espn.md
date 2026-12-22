# ESPN (football)

Checked: 22.12.2026 against live answers — every address below read once more, without a key, and compared with the
fields listed here (Log); later that day the match summary was read again for the match popup's statistics, cards and
line-ups, and three summaries were saved (*The match summary*). First checked 19.10.2026 against live answers, saved trimmed as test samples in `scripts/fixtures/espn/`
(Galatasaray's fixtures and results, the Champions League and Süper Lig tables, a month of the Champions
League — four matches, and the whole of October 2026 trimmed to the fields we read in `scoreboard-cl-month.json` —
Galatasaray's squad and club, one match summary, team and league search). `verify-football-model`
reads them through the real parsers; the three summaries are read by `verify-football-match`.
25.10.2026: the five big leagues' slugs, names and logos read from their live scoreboards for the suggestions —
`eng.1` English Premier League, `esp.1` Spanish LALIGA, `ger.1` German Bundesliga, `ita.1` Italian Serie A,
`fra.1` French Ligue 1 (`leaguelogos/soccer/500/{23,15,10,12,9}.png`).

**Not an official API.** ESPN closed its public developer API in 2014. These are the undocumented endpoints
espn.com's own pages use: free, no key, current data — and unsupported: a field or a whole endpoint can change
or go without warning. So every answer is checked where it enters (`footballModel.ts` parsers turn anything
odd into "nothing", never a crash), the page renders inside `ErrorBoundary`, and a failed read says "Football
data isn't available right now". Private, read-only, low volume (a person's page) — never anything public or
commercial.

## How we authenticate

None. The browser calls ESPN directly: every answer we read carries `access-control-allow-origin: *`, there is no
key or secret, and nothing is sent but the ids in the URL. No edge function. **Not every ESPN address does:**
`/teams/{id}` (the club) answers without the header since about 31.10.2026, so a browser can't read it — see Traps.

## Endpoints we call

Base `https://site.api.espn.com`; search on `https://site.web.api.espn.com`.

| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `GET /apis/site/v2/sports/soccer/all/teams/{teamId}/schedule?fixture=true` | `espnApi.fetchTeamFixtures` | a followed team's next matches, **every competition in one call** (Süper Lig + Champions League for Galatasaray); the subscription's sync | the whole season ahead |
| `GET /apis/site/v2/sports/soccer/all/teams/{teamId}/schedule` | `espnApi.fetchTeamResults`, `espnApi.fetchTeam` | a followed team's results this season; the club popup's club (its `team` and `season`) | newest first |
| `GET /apis/site/v2/sports/soccer/{league}/scoreboard?dates=YYYYMM` | `espnApi.fetchLeagueMonth` | a followed tournament's matches: this month and next | **a day range (`YYYYMMDD-YYYYMMDD`) answers 400 for the Champions League** (and for `tur.1`, 22.12.2026) — a month (`YYYYMM`) or one day works |
| `GET /apis/v2/sports/soccer/{league}/standings` | `espnApi.fetchStandings` | tables | one table per group (`children[]`) |
| `GET /apis/site/v2/sports/soccer/{league}/teams/{teamId}/roster` | `espnApi.fetchRoster` | the club popup's squad, the player popup | needs a real league: under `all` it answers no squad (an empty one in 10.2026, HTTP 400 on 22.12.2026) |
| `GET /apis/site/v2/sports/soccer/{league}/summary?event={eventId}` | `espnApi.fetchMatch` | the match popup; a planned match outside the subscription is re-checked by it | 250–290 KB (20–26 KB compressed); we read `header`, `gameInfo`, `rosters`, `boxscore` — *The match summary* |
| `GET /apis/search/v2?query=…&limit=10` (site.web.api) | `espnApi.search` | "+ Follow": teams and tournaments | mixed sports — only `sport: "soccer"` kept |

`cache-control: max-age` is 1–20 seconds (22.12.2026; 1–9 in 10.2026); we cache in the app instead (TanStack Query: tables and squads
`STALE.long`, fixtures `STALE.default`, a match being played `STALE.live` with a refetch every minute only
while one is live).

## Fields we read

| Field | Shape seen | Where it goes |
|---|---|---|
| `events[].id`, `date` (UTC `2026-10-21T16:45Z`), `timeValid` | string, ISO without seconds, boolean | match id, kick-off (shown in Europe/Oslo), whether the time is fixed |
| `events[].league.slug`, `.name` (schedule only) | `uefa.champions`, `UEFA Champions League` | the competition |
| `competitions[0].competitors[]`: `homeAway`, `team.id`, `.displayName`, `.shortDisplayName`, `.abbreviation`, logo | logo is `team.logos[0].href` in a schedule, `team.logo` (string) in a scoreboard | the two sides |
| `competitors[].score` | **an object `{ value, displayValue }` in a schedule, a string `"2"` in a scoreboard**, absent before kick-off | the score |
| `competitors[].winner` | boolean | W / D / L |
| `status.type.state` / `.name` / `.shortDetail`, `status.displayClock` | seen: `pre` / `post`, `STATUS_SCHEDULED`, `STATUS_FULL_TIME`, `"FT"`, `"Scheduled"`; and, on 22.12.2026, `STATUS_POSTPONED` with **`state: "post"`**, `completed: false`, `shortDetail: "Postponed"`, `displayClock: "0'"` (read, not saved as a sample). **Not seen yet** (assumed from ESPN's own naming, unchecked): `in`, `"67'"`, `"HT"`, `STATUS_CANCELED` / `_SUSPENDED` / `_ABANDONED` — save a live and a postponed sample when one comes | live, done, postponed |
| `competitions[0].venue.fullName`, `.address.city` | text | stadium |
| `seasonType.name` | `"League Phase"` | the round |
| `competitions[0].details[]` (scoreboard): `type.text`, `clock.displayValue`, `athletesInvolved[0].displayName`, `team.id` | `"Goal"`, `"22'"` | goals in a match row |
| standings `name` (the tournament), `children[].name`, `.standings.entries[]`: `team`, `note.{color,description}`, `stats[]` by `name` | `rank`, `gamesPlayed`, `wins`, `ties`, `losses`, `pointsFor`, `pointsAgainst`, `pointDifferential`, `points` | tables; the note's colour marks qualification places |
| roster `athletes[]`: `displayName`, `jersey`, `position.name`, `age`, `dateOfBirth`, `citizenship`, `flag.href`, `height` (inches), `weight` (lbs) | **imperial** — shown as cm / kg | squad, player popup |
| schedule `team`: `displayName`, `logo`, `color`, `standingSummary`, `recordSummary`, `clubhouse`; schedule `season.name`, `events[].league.{slug,name}` | `"1st in Turkish Super Lig"`, `"8-1-1"` (W-D-L), `"2026-27 Turkish Super Lig"` | club popup; the club's own league = the league its season is named after (`"2026-27 LALIGA"` → `"Spanish LALIGA"` → `esp.1`), else the one it played most in, friendlies aside (`footballModel.parseScheduleTeam`) |
| summary `rosters[]`, `boxscore.teams[]`, `header.competitions[0].details[]`, `gameInfo` | see *The match summary* | the match popup: line-ups, statistics, goals and red cards, stadium and crowd |
| search `results[]` of type `team` / `league`: `contents[].displayName`, `uid` (`s:600~t:432`), `defaultLeagueSlug`, `subtitle`, `image.default`, `sport` | | "+ Follow" |

## The match summary

`GET /apis/site/v2/sports/soccer/{league}/summary?event={eventId}` — one request per match popup, read by
`footballMatchDetail.parseMatchDetail` (its code loads with the first match read, not with the page). Shapes below
are from three answers read on 22.12.2026 and saved, cut to these fields, in `scripts/fixtures/espn/`:

| Sample | Match | State |
|---|---|---|
| `summary.json` | Sarpsborg FK 0–3 Rosenborg, `nor.1` (the match of the 19.10.2026 sample, read again) | played |
| `summary-red-card.json` | FC GOA 2–1 Mohun Bagan Super Giant, `ind.1` | played, one red card |
| `summary-pre.json` | Braga – Académico de Viseu, `por.1`, read 26 minutes before kick-off | not started, line-ups announced |

**What we read**

| Part | Field | Shape seen | Where it goes |
|---|---|---|---|
| `boxscore.teams[]` | `homeAway` | `"home"` / `"away"` | which side |
| | `statistics[]`: `name`, `displayValue` | `{ "name": "possessionPct", "displayValue": "51.4", "label": "Possession" }` — **the number is a string, and there is no `value`** | the comparison |
| | — `possessionPct` | `"51.4"` / `"48.6"` (per cent, one decimal) | Possession, as whole per cents that add up to 100 |
| | — `totalShots`, `shotsOnTarget`, `wonCorners`, `foulsCommitted`, `yellowCards`, `redCards` | `"14"`, `"5"`, `"7"`, `"15"`, `"2"`, `"0"` | Shots, On target, Corners, Fouls, Yellow cards, Red cards (that line only when one was shown) |
| `header.competitions[0].details[]` | `scoringPlay`, `redCard`, `penaltyKick`, `ownGoal` | booleans; a goal has `scoringPlay: true`, a sending-off `redCard: true` with `scoringPlay: false` | goals and red cards by minute |
| | `clock.displayValue` | `"29'"`, `"45'+4'"`, `"90'+7'"` | the minute |
| | `team.id`, `participants[0].athlete.displayName` | `"438"`, `"Aslak Witry"` | whose it was, and who |
| `rosters[]` | `homeAway`, `formation` | `"4-4-2"`, `"4-2-3-1"` | one line-up a side, its heading |
| | `roster[]`: `starter`, `jersey`, `athlete.displayName`, `position.abbreviation` | `true`, `"87"`, `"Leander Oy"`, `"G"`, `"CD-L"` (a substitute: `"SUB"`; unknown: `"-"`) | the eleven and the bench, with shirt numbers |
| | `roster[].plays[]`: `substitution`, `yellowCard`, `redCard`, `clock.displayValue` | `{ "clock": { "displayValue": "68'" }, "substitution": true, "yellowCard": false, "redCard": false, … }` — only on a player something happened to; absent before kick-off | a player's card, and the minute he went off (a starter) or came on (a substitute) |
| `gameInfo` | `venue.fullName`, `venue.address.city`, `attendance` | text, text, number (`0` = unknown; absent before kick-off) | stadium and crowd |

Every field is guarded where it enters: a statistic is a non-negative number (a count a whole one, at most 199),
possession is two shares of 0–100 that add up to 100 (the rounded shares are the bar's widths), a minute matches
`29'` / `90'+7'` or is empty, a shirt number is one to three digits, a formation digits and hyphens, a name at
most 60 characters, a stadium's and a city's name at most 80 (also in a schedule's and a scoreboard's matches); at most 40 names a side, 40 details, 80 statistics and 12 plays are read.
Everything is drawn as text. No link and no image address is built from the summary — the two club logos come
from the header's `team.logos[0].href` through `TeamLogo`, as on the page.

**What we leave, and why**

- `statistics[]`' other names — `offsides`, `saves`, `shotPct`, `penaltyKickGoals`, `penaltyKickShots`,
  `accuratePasses`, `totalPasses`, `passPct`, `accurateCrosses`, `totalCrosses`, `crossPct`, `totalLongBalls`,
  `accurateLongBalls`, `longballPct`, `blockedShots`, `effectiveTackles`, `totalTackles`, `tacklePct`,
  `interceptions`, `effectiveClearance`, `totalClearance`: the popup stays a short comparison. The `*Pct` ones
  are fractions rounded to one decimal (`"0.8"`), too coarse to show; crosses and long balls were `"0"` for
  both sides of a whole match in `nor.1`, and `ind.1` sends only their `*Pct`.
- `statistics[].label`: ESPN's own wording is uneven (`"SHOTS"`, `"ON GOAL"`, `"Corner Kicks"`); the labels are ours.
- `keyEvents[]` (`type.type`: `goal`, `yellow-card`, `red-card`, `substitution`; `clock`, `team.id`,
  `participants[]` — for a substitution the player coming on first, then the one going off): every yellow card and
  substitution as a line would bury the goals. The same facts sit on each player's `plays[]`, which the line-ups
  read. Absent before kick-off.
- `roster[].subbedIn` / `subbedOut`: two shapes (Traps); `plays[]` says the same with the minute.
- `roster[].subbedInFor` / `subbedOutFor` (the other player), `formationPlace` (`"1"`–`"11"`, `"0"` or missing
  for a substitute), `stats[]` (per player: appearances, fouls, cards, goals …), `athlete.links`, `jerseyImages`.
- `lastFiveGames`, `standings`, `leaders`, `seasonseries`, `commentary`: the club popup and the tables already
  cover form and standings; commentary is long text.
- `pickcenter`, `odds`, `broadcasts`, `news`, `videos`: as below.

**Traps**

- **Before kick-off `statistics[]` is not empty: it holds the teams' SEASON totals** — `goalDifference`,
  `totalGoals`, `goalAssists`, `goalsConceded` (`summary-pre.json`). Statistics are read only for a match being
  played or played, and only by the names above, so a season total is never shown as this match's.
- **A summary's goal has `participants[].athlete`, not a scoreboard's `athletesInvolved[]`.** Until 22.12.2026
  the popup read the scoreboard's field, so every goal in it said "Goal" instead of the scorer.
- **The header's `details[]` has goals and red cards, never yellow cards** (the scoreboard's `details[]` has all
  three, with `type.text` and `yellowCard`).
- **`subbedIn` / `subbedOut` change shape:** a boolean once the match is played, `{ "didSub": false }` before
  kick-off. Not read.
- **A league without statistics, or a line-up not announced, was not seen.** The parser shows nothing for each
  form it could take — no `boxscore`, no `teams`, no or an empty `statistics`, one side only, every count `0`
  with no possession; `rosters` missing, a side without `roster`, or an empty one (`verify-football-match`).
- **Names and numbers can be missing:** a player without a name is left out, one without a shirt number shows
  his name alone; a goal without a scorer says "Goal".
- **A second yellow card** (two yellows, then the red) was not seen: the player's line shows a red card when any
  of his plays has `redCard: true`.
- **A live answer is still unseen** (`state: "in"`): the statistics and plays are assumed to fill in as the match
  goes, in the played match's shapes; the check uses a played sample made live by hand.

## Fields we deliberately don't use

- **In the match summary:** see *The match summary* → What we leave.
- **Odds, pick center, betting** (`odds`, `pickcenter`): not wanted.
- **Broadcasts**: US channels only (`Paramount+`), wrong for Norway.
- **News, videos, articles** in search and summary: a lot of data for little use; links go to espn.com instead.
- **Headshots**: rarely present for football players.

## Traps

- **Score shape differs** between endpoints (object vs string) — `footballModel.scoreOf` reads both.
- **A scoreboard says `"0"` before kick-off** — a score is read only once a match is live or over.
- **A squad needs a real league**: `all/teams/{id}/roster` answered an empty list in 10.2026 and answers HTTP 400 since at least 22.12.2026 (`{"code":400,"message":"Error invoking GET: …/leagues/all/season, status=400 …"}`); the club's own league comes from its schedule's season name (above).
- **A postponed match says `state: "post"`**, like a finished one (seen 22.12.2026): only `status.type.name` tells them apart. `footballModel.stateOf` reads the name first, so it shows as postponed, never as a result.
- **`/teams/{id}` lost its CORS header** (still so on 22.12.2026; checked 31.10.2026 with an `Origin` header: no `access-control-allow-origin`, under `all`, `tur.1` and `eng.1`, on `site.api` and `site.web.api`; its schedule, roster and standings still send it). The club popup said "Couldn't load this club"; it reads the club from `all/teams/{id}/schedule` instead (`parseScheduleTeam`).
- **A scoreboard's events have no `seasonType`** (no round name); a summary's `header` has no venue — it is in `gameInfo.venue`; `attendance` is `0` when unknown.
- **A day range fails** on some leagues' scoreboard (400 "Failed to get events endpoint." — the Champions League and `tur.1` on 22.12.2026); a month works.
- **`timeValid: false`**: far-ahead fixtures carry a placeholder time. They show as "time not set" and are never put
  in your day with a time until ESPN fixes it (the subscription waits for it).
- **Times are UTC** (`Z`) with no seconds; `status.type.detail` is in US Eastern time — never shown.
- **Names**: `name` reads "Galatasaray at Lille" (away first, American style); titles are built home first
  ("Lille – Galatasaray").
- **Imperial units** in rosters.
- **Results are newest first**, fixtures oldest first.
- **Mixed sports in search** (golf, rugby…); filter `sport === 'soccer'`.
- **Compressed answers**: some scoreboard answers come gzip-encoded (browsers handle it; `curl` needs `--compressed`).
- The World Cup 2026 has ended and the Euro's last edition is 2024: following them (`fifa.world`, `uefa.euro` — both checked
  live 19.10.2026) shows their next edition when ESPN lists it; the qualifiers (`fifa.worldq.uefa`, `uefa.euroq`) are
  tournaments of their own.

## Log

### 22.12.2026 — the match popup reads the statistics, the cards and the substitutions

The owner, 22.12.2026: "Also do a check for api and integrations if there some sort of updates or New features we can
use add them and update the files". The check below found parts of the summary answer the app didn't read; the lead
offered this option and the owner picked it (the lead's words): "Match stats — possession, shots, cards and line-ups
in the match popup, from data the football source already sends."

- **Read live, four requests, no key:** the summary of the saved match again (`nor.1`), today's `all/scoreboard`
  once to find a match not started and one with a red card, and their two summaries (`por.1`, `ind.1`). Saved cut
  to the fields in *The match summary*: `summary.json` (replaces the 19.10.2026 sample of the same match; 22 KB,
  was 39), `summary-red-card.json`, `summary-pre.json`.
- **Now read from the answer the popup already asked for — no new request:** `boxscore.teams[].statistics[]`
  (possession, shots, on target, corners, fouls, yellow and red cards), the header's `details[]` for red cards
  beside the goals, and each player's `plays[]` for his card and substitution.
- **Found and fixed:** the popup's goals had no scorer — a summary names him in `participants[].athlete`, the
  scoreboard in `athletesInvolved[]` (Traps).
- **Found, noted:** before kick-off the statistics list holds season totals; `subbedIn` / `subbedOut` have two
  shapes; `gameInfo.attendance` is absent before kick-off.
- **`all/scoreboard`** (still unused by the app): its events carry no `league` object — the competition is only in
  `uid` (`s:600~l:715~e:…`) and in a link; `season.slug` names the round or the season.
- **Still unseen:** a live summary, a line-up not announced, a league without statistics, a second yellow card.

### 22.12.2026 — re-checked against the provider

No code changed. ESPN has no documentation and no change log, so the check is the live answers themselves: each
address in the table read once on 22.12.2026 with an `Origin` header and no key (Galatasaray, `tur.1`,
`uefa.champions`), and each field in "Fields we read" looked up in the answer. Nothing was saved to
`scripts/fixtures/espn/`.

- **Confirmed — still answering, still `access-control-allow-origin: *`:** the team schedule (with and without
  `fixture=true`), the scoreboard by month, the standings, the roster under a real league, the match summary and the
  search (`https://site.api.espn.com/apis/site/v2/sports/soccer/…`, `…/apis/v2/sports/soccer/{league}/standings`,
  `https://site.web.api.espn.com/apis/search/v2`).
- **Confirmed — every field in the table is where the table says:** the score is an object in a schedule
  (`value`, `displayValue`) and a string in a scoreboard; `timeValid` (15 of the 20 coming fixtures carry `false`);
  one schedule call covers every competition (Süper Lig and Champions League); results newest first, fixtures oldest
  first; scoreboard `details[]` with goals and cards; standings `children[]` with `note` and the nine stats;
  roster in inches and pounds; summary `rosters[]` with `formation`, `gameInfo.venue` and `attendance: 0`; search
  results of type `team` and `league` with `uid`, `defaultLeagueSlug`, `image.default`, `sport`.
- **Confirmed — `/teams/{id}` still has no CORS header** (`all` and `tur.1` on `site.api`, `tur.1` on
  `site.web.api`): the club must keep coming from the schedule answer.
- **Changed — `all/teams/{id}/roster`** answers HTTP 400 now instead of an empty squad (Traps). No effect: the app
  asks under a real league.
- **Changed — the day range** also fails for `tur.1` (it was noted for the Champions League only).
- **New — a postponed match seen live** (`soccer/all/scoreboard`, a league we don't follow): `STATUS_POSTPONED`,
  with `state: "post"` (the table and Traps). The parser already reads it correctly. A live match (`in`, the minute,
  `HT`) and a cancelled one are still unseen.
- **New, unused — in answers we already read (no extra call):**
  - the match summary's `boxscore.teams[].statistics[]` (`possessionPct`, `totalShots`, `shotsOnTarget`,
    `wonCorners`, `foulsCommitted`, `yellowCards`, `redCards`, `offsides`, `saves`, passes), `keyEvents[]` (goals,
    cards and substitutions with their minute), `lastFiveGames`, `standings`, and per player `subbedIn` /
    `subbedOut`;
  - a scoreboard event's `season.slug` (`league-phase`): the round, which a scoreboard was noted as not carrying
    (it has no `seasonType`), and `venue` on the event itself.
- **New, unused — one more address:** `GET /apis/site/v2/sports/soccer/all/scoreboard` answers one day's matches of
  every competition in one call (13 on 22.12.2026), with the CORS header.
- **Community notes** (web search, 22.12.2026): no report of these football addresses being closed or moved in 2026.
  Unofficial, so this proves nothing about tomorrow.

### 31.10.2026 — the club moves to the schedule answer

The club popup (on Football and from Personal's Football card) failed with "Couldn't load this club. Try again":
`/teams/{id}` answers 200 but without `access-control-allow-origin`, so the browser refuses it. The schedule
answer (`all/teams/{id}/schedule`, CORS ✓) has the same club fields (`team.standingSummary`, `recordSummary`,
`clubhouse`, `logo`, `color`) but no `defaultLeague`; the club's league now comes from `season.name` matched to an
event's league (checked live on Galatasaray tur.1, Arsenal eng.1, Real Madrid esp.1, Mainz ger.1; France, a
national team, falls back to its most-played competition). The old `team.json` sample went; `sched-res.json` and
`sched-fix.json` carry the fields. The club and its results read the same address, so `espnApi.getJson` sends one request when both ask at once (each caller parses its own copy).

### 19.10.2026 — first use

The Football page under Media (`docs/features/football.md`): followed teams and tournaments, fixtures,
results, tables, club, squad and match popups, "Plan it" and subscribing to a team. Every endpoint above was
read live once; the samples are in `scripts/fixtures/espn/`.
