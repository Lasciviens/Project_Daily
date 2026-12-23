// Checks the match popup's reading of ESPN's match summary
// (src/features/football/footballMatchDetail.ts) against real answers saved in
// scripts/fixtures/espn/ (docs/integrations/espn.md, "The match summary"): a
// played match, one with a red card, one before kick-off with its line-ups
// announced — then missing and hostile fields, and every case that must show
// nothing.
//   node scripts/verify-football-match.cjs
require('sucrase/register')
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const D = require('../src/features/football/footballMatchDetail.ts')

let n = 0
const eq = (a, b, msg) => { assert.deepStrictEqual(a, b, msg); n++ }
const fx = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/espn', `${name}.json`), 'utf8'))
const copy = v => JSON.parse(JSON.stringify(v))
const row = s => [s.key, s.label, s.home, s.away]
const mark = p => [p.name, p.number, p.card, p.on, p.off]

// ── A played match (Sarpsborg FK 0–3 Rosenborg, nor.1) ──
const post = D.parseMatchDetail(fx('summary'))
{
  eq([post.match.id, post.match.league?.slug, post.match.home.team.short, post.match.home.score, post.match.away.score, post.match.away.team.short],
    ['401843461', 'nor.1', 'Sarpsborg FK', 0, 3, 'Rosenborg'], 'the summary\'s header is a match')
  eq([post.match.venue, post.match.city], ['Sarpsborg Stadion', 'Sarpsborg'], 'venue from gameInfo')
  eq(post.attendance, null, 'attendance 0 is unknown, not "0 people"')
  eq(post.lineups.map(l => [l.side, l.formation, l.starters.length, l.bench.length]), [['home', '4-4-2', 11, 9], ['away', '4-4-2', 11, 7]], 'both line-ups: formation, eleven starters, the bench')
  eq(post.lineups[0].starters[0], { name: 'Leander Oy', number: '87', position: 'G', card: null, on: null, off: null }, 'a starter nothing happened to')

  eq(post.stats.map(row), [
    ['possession', 'Possession', 51, 49], ['shots', 'Shots', 14, 20], ['onTarget', 'On target', 5, 6],
    ['corners', 'Corners', 7, 8], ['fouls', 'Fouls', 15, 17], ['yellowCards', 'Yellow cards', 2, 3],
  ], 'the comparison, in the order shown: possession "51.4" / "48.6" as whole per cents; no red card, so no red-card line')
  eq(post.stats.find(s => s.key === 'possession').home + post.stats.find(s => s.key === 'possession').away, 100, 'the two shares add up to 100')

  eq(post.events, [
    { kind: 'goal', minute: '29\'', player: 'Aslak Witry', teamId: '438' },
    { kind: 'goal', minute: '36\'', player: 'Adrian Pereira', teamId: '438' },
    { kind: 'goal', minute: '90\'+7\'', player: 'Jonas Mortensen', teamId: '438' },
  ], 'goals by minute, the scorer from participants[0].athlete (a summary has no athletesInvolved)')

  const home = post.lineups[0]
  eq(mark(home.starters.find(p => p.name === 'Sander Christiansen')), ['Sander Christiansen', '8', 'yellow', null, '68\''], 'a starter booked, then taken off: the card and the minute he went off')
  eq(mark(home.starters.find(p => p.name === 'Daniel Karlsbakk')), ['Daniel Karlsbakk', '11', 'yellow', null, null], 'a booking alone')
  eq(mark(home.bench.find(p => p.name === 'Victor Halvorsen')), ['Victor Halvorsen', '22', null, '68\'', null], 'a substitute: the minute he came on')
  eq(mark(home.bench.find(p => p.name === 'Marius Lode')), ['Marius Lode', '2', null, null, null], 'a substitute who stayed on the bench')
  eq([home.starters.filter(p => p.off != null).length, home.bench.filter(p => p.on != null).length], [5, 5], 'five went off, five came on')
  eq(post.lineups.flatMap(l => [...l.starters, ...l.bench]).filter(p => p.card === 'yellow').length, 5, 'five yellow cards, as the statistics say (2 + 3)')
}

// ── A red card (FC GOA 2–1 Mohun Bagan Super Giant, ind.1) ──
{
  const d = D.parseMatchDetail(fx('summary-red-card'))
  eq(d.stats.map(row).slice(-2), [['yellowCards', 'Yellow cards', 2, 1], ['redCards', 'Red cards', 0, 1]], 'a red card shown: its line is there')
  eq(d.stats.length, 7, 'another league sends the same statistics')
  eq(d.events.map(e => [e.kind, e.minute, e.player, e.teamId]), [
    ['goal', '7\'', 'Christian Borrego', '18003'], ['goal', '45\'+4\'', 'Muhammed Nemil', '18003'],
    ['goal', '51\'', 'Dejan Drazic', '20774'], ['red card', '90\'+1\'', 'Subashish Bose', '20774'],
  ], 'the red card is in the header\'s details, after the goals, by minute')
  const away = d.lineups.find(l => l.side === 'away')
  eq(mark(away.starters.find(p => p.name === 'Subashish Bose')), ['Subashish Bose', '15', 'red', null, null], 'sent off: a red card on his line, no substitution')
  eq(mark(away.bench.find(p => p.name === 'Deepak Tangri')), ['Deepak Tangri', '22', 'yellow', '34\'', null], 'a substitute who came on and was booked')
}

// ── Before kick-off, line-ups announced (Braga – Académico de Viseu, por.1) ──
const pre = D.parseMatchDetail(fx('summary-pre'))
{
  eq(pre.match.state, 'pre', 'not started')
  eq(fx('summary-pre').boxscore.teams[0].statistics.map(s => s.name), ['goalDifference', 'totalGoals', 'goalAssists', 'goalsConceded'], 'the sample: before kick-off the list holds SEASON totals')
  eq(pre.stats, [], 'season totals are never shown as this match\'s statistics')
  eq(pre.events, [], 'nothing has happened')
  eq(pre.lineups.map(l => [l.side, l.formation, l.starters.length, l.bench.length]), [['home', '4-2-3-1', 11, 12], ['away', '4-2-3-1', 11, 12]], 'the announced line-ups show before kick-off')
  eq(pre.lineups.flatMap(l => [...l.starters, ...l.bench]).filter(p => p.card || p.on != null || p.off != null), [], 'no card or substitution before kick-off ({ didSub: false } is not read)')
  eq(pre.lineups[1].bench.find(p => p.name === 'António David Ribeiro Nunes').number, '70', 'a name with its own letters stays as given')

  // The same answer once the match is played would still need real names: season totals never pass as match statistics.
  const played = copy(fx('summary-pre'))
  played.header.competitions[0].status.type = { name: 'STATUS_FULL_TIME', state: 'post', shortDetail: 'FT' }
  eq(D.parseMatchDetail(played).stats, [], 'unknown statistic names are left, whatever the state')
}

// ── Nothing shown ──
{
  const base = fx('summary')
  const with_ = change => { const c = copy(base); change(c); return D.parseMatchDetail(c) }
  eq(with_(c => { delete c.boxscore }).stats, [], 'no boxscore: no statistics')
  eq(with_(c => { c.boxscore = { teams: [] } }).stats, [], 'no teams')
  eq(with_(c => { c.boxscore.teams.forEach(t => { t.statistics = [] }) }).stats, [], 'a league without statistics: an empty list')
  eq(with_(c => { c.boxscore.teams.forEach(t => { delete t.statistics }) }).stats, [], 'no list at all')
  eq(with_(c => { c.boxscore.teams.forEach(t => { t.statistics = t.statistics.filter(s => s.name !== 'possessionPct').map(s => ({ ...s, displayValue: '0' })) }) }).stats, [],
    'every count 0 and no possession: no statistics, not a column of zeros')
  eq(with_(c => { c.boxscore.teams[1].statistics = [] }).stats, [], 'one side only: a comparison needs both')
  eq(with_(c => { c.boxscore.teams = [c.boxscore.teams[0], c.boxscore.teams[0]] }).stats, [], 'two home sides, no away side')
  for (const state of ['STATUS_SCHEDULED', 'STATUS_POSTPONED', 'STATUS_CANCELED']) {
    eq(with_(c => { c.header.competitions[0].status.type = { name: state, state: state === 'STATUS_SCHEDULED' ? 'pre' : 'post' } }).stats, [], `${state}: no statistics`)
  }
  eq(with_(c => { delete c.rosters }).lineups, [], 'no rosters: no line-ups')
  eq(with_(c => { c.rosters = c.rosters.map(r => ({ homeAway: r.homeAway, formation: r.formation })) }).lineups, [], 'a line-up not announced (no names): nothing, not an empty heading')
  eq(with_(c => { c.rosters = c.rosters.map(r => ({ ...r, roster: [] })) }).lineups, [], 'an empty list of names: nothing')
  eq(with_(c => { c.rosters = [c.rosters[0]] }).lineups.map(l => l.side), ['home'], 'one side announced: that side')
  eq(with_(c => { c.header.competitions[0].details = [] }).events, [], 'no goals, no cards: no events')
  eq(with_(c => { delete c.header.competitions[0].details }).events, [], 'no details')
  eq(D.parseMatchDetail({ header: null }), null, 'no header, no match')
  eq(D.parseMatchDetail(null), null, 'no answer, no match')
  eq(D.parseMatchDetail('<html>'), null, 'not an object')
}

// ── Parts of the comparison ──
{
  const base = fx('summary')
  const stat = (name, home, away) => {
    const c = copy(base)
    c.boxscore.teams.forEach(t => { t.statistics.find(s => s.name === name).displayValue = t.homeAway === 'home' ? home : away })
    return D.parseMatchDetail(c).stats
  }
  eq(stat('possessionPct', '60', '55').some(s => s.key === 'possession'), false, 'shares that don\'t add up to 100 aren\'t a possession')
  eq(stat('possessionPct', '0', '0').some(s => s.key === 'possession'), false, 'possession 0 / 0 (not measured) is left out; the counts stay')
  eq(stat('possessionPct', '0', '0').length, 5, 'the five counts stay')
  eq(row(stat('possessionPct', '100', '0')[0]), ['possession', 'Possession', 100, 0], 'all of the ball')
  eq(row(stat('possessionPct', '50.5', '49.5')[0]), ['possession', 'Possession', 51, 49], 'rounded, still 100 together')
  eq(stat('possessionPct', '100.6', '0').some(s => s.key === 'possession'), false, 'a share above 100 isn\'t a possession (it would draw a 101 % bar beside −1 %)')
  eq(stat('possessionPct', '0', '100.9').some(s => s.key === 'possession'), false, 'the same for the away side')
  eq(row(stat('possessionPct', '99.6', '0.2')[0]), ['possession', 'Possession', 100, 0], 'rounding up never passes 100')
  for (const [h, a] of [['100', '0.9'], ['0.4', '100'], ['99.5', '1.4'], ['0', '99.2'], ['-0.4', '100']]) {
    const p = stat('possessionPct', h, a).find(s => s.key === 'possession')
    eq(!p || (p.home >= 0 && p.home <= 100 && p.away >= 0 && p.away <= 100 && p.home + p.away === 100), true, `possession ${h} / ${a}: left out, or two shares of 0–100 that make 100`)
  }
  eq(stat('totalShots', '', '20').some(s => s.key === 'shots'), false, 'an empty number: that line is left out')
  eq(stat('totalShots', '-3', '20').some(s => s.key === 'shots'), false, 'a negative count')
  eq(stat('totalShots', '14.5', '20').some(s => s.key === 'shots'), false, 'half a shot')
  eq(stat('totalShots', '4000', '20').some(s => s.key === 'shots'), false, 'a number no match reaches')
  eq(stat('totalShots', 'Infinity', '20').some(s => s.key === 'shots'), false, 'not a finite number')
  eq(stat('totalShots', '<img src=x onerror=alert(1)>', '20').some(s => s.key === 'shots'), false, 'markup instead of a number')
  eq(stat('totalShots', '14', '20').length, 6, 'the other lines are untouched by one bad line')
  const many = copy(base)
  many.boxscore.teams[0].statistics = [...Array.from({ length: 500 }, (_, i) => ({ name: `x${i}`, displayValue: '1' })), ...many.boxscore.teams[0].statistics]
  eq(D.parseMatchDetail(many).stats, [], 'only the first 80 statistics of a side are read')
  const twice = copy(base)
  twice.boxscore.teams[0].statistics.push({ name: 'totalShots', displayValue: '99' })
  eq(D.parseMatchDetail(twice).stats.find(s => s.key === 'shots').home, 14, 'a name given twice: the first counts')
}

// ── Hostile and odd fields: text is cut, numbers and minutes have one form ──
{
  const c = copy(fx('summary'))
  const people = c.rosters[0].roster
  people[0].athlete.displayName = `<script>alert(1)</script>${'A'.repeat(500)}`
  people[1].jersey = 'javascript:alert(1)'
  people[2].jersey = 7
  people[3].plays = [{ clock: { displayValue: '<b>45</b>' }, substitution: true }]
  people[4].plays = 'x'
  people[5].athlete = { displayName: '   ' }
  people[6].plays = Array.from({ length: 50 }, () => ({ yellowCard: false })).concat([{ redCard: true }])
  people[7].plays = [{ yellowCard: true }, { redCard: true }]
  people[8].plays = [{ yellowCard: 'true', redCard: 1, substitution: 'yes' }]
  c.rosters[0].formation = '<svg onload=alert(1)>'
  c.rosters[1].roster = Array.from({ length: 300 }, (_, i) => ({ starter: i < 200, jersey: String(i), athlete: { displayName: `Player ${i}` } }))
  c.rosters.push({ homeAway: 'home', roster: [{ starter: true, athlete: { displayName: 'A second home side' } }] }, { homeAway: 'sideways', roster: [] })
  c.header.competitions[0].details = [
    { scoringPlay: true, clock: { displayValue: '12:34 PM' }, team: { id: '../../x' }, participants: [{ athlete: { displayName: 'B'.repeat(400) } }] },
    { scoringPlay: true, ownGoal: true, clock: { displayValue: '5\'' }, team: { id: '438' }, participants: [] },
    { scoringPlay: true, penaltyKick: true, clock: { displayValue: '120\'+3\'' }, team: { id: 438 }, participants: [{ athlete: { displayName: 'Ola Nordmann' } }] },
    { scoringPlay: 'true', redCard: 'true' },
    null, 'x', 7,
    ...Array.from({ length: 200 }, () => ({ redCard: true })),
  ]
  c.gameInfo.attendance = 1e9
  const d = D.parseMatchDetail(c)
  const home = d.lineups[0]
  eq(home.starters[0].name.length, 60, 'a name is cut to 60 characters (it is drawn as text, never as markup)')
  eq(home.starters[1].number, null, 'a shirt number is 1–3 digits or nothing')
  eq(home.starters[2].number, '7', 'a number given as a number')
  eq(home.starters[3].off, '', 'a substitution whose minute isn\'t a minute: taken off, minute unknown')
  eq([home.starters[4].card, home.starters[4].off], [null, null], 'plays that aren\'t a list')
  eq(home.starters.some(p => !p.name.trim()), false, 'a player without a name is left out')
  eq(home.starters.length, 10, 'ten of the eleven had a name')
  eq(d.lineups[0].starters[5].card, null, 'only a player\'s first 12 plays are read')
  eq(d.lineups[0].starters[6].card, 'red', 'a yellow and a red: the red')
  eq([d.lineups[0].starters[7].card, d.lineups[0].starters[7].off], [null, null], 'only true is a card or a substitution')
  eq(home.formation, null, 'a formation is digits and hyphens or nothing')
  eq(d.lineups.length, 2, 'one line-up a side: a second home side and an unknown side are left')
  eq(d.lineups[1].starters.length + d.lineups[1].bench.length, 40, 'a side\'s list is cut to 40 names')
  eq(d.events.length, 36, 'only the first 40 details are read: 3 goals and 33 red cards, the 4 odd ones dropped')
  eq([d.events[0].minute, d.events[0].teamId, d.events[0].player.length], ['', '', 60], 'a clock that isn\'t a minute, a team id that isn\'t a number, a long name: empty, empty, cut')
  eq([d.events[1].kind, d.events[1].player], ['own goal', ''], 'an own goal with no player')
  eq([d.events[2].kind, d.events[2].minute, d.events[2].teamId], ['penalty', '120\'+3\'', '438'], 'a penalty in added time of extra time')
  eq(d.attendance, null, 'a crowd no stadium holds is unknown')
  const place = copy(fx('summary'))
  place.gameInfo.venue = { fullName: 'S'.repeat(300), address: { city: 'C'.repeat(300) } }
  eq([D.parseMatchDetail(place).match.venue.length, D.parseMatchDetail(place).match.city.length], [80, 80], 'a stadium\'s and a city\'s name are cut to 80 characters')
  const crowd = copy(fx('summary')); crowd.gameInfo.attendance = 21166
  eq(D.parseMatchDetail(crowd).attendance, 21166, 'a real crowd')
}

// ── A match being played: the sample made live by hand (ESPN's live answer isn't saved yet) ──
{
  const c = copy(fx('summary-red-card'))
  c.header.competitions[0].status = { displayClock: '67\'', type: { name: 'STATUS_SECOND_HALF', state: 'in', shortDetail: '67\'' } }
  const d = D.parseMatchDetail(c)
  eq([d.match.state, d.match.clock, d.stats.length, d.events.length], ['in', '67\'', 7, 4], 'while it is played: the statistics and events show')
}

// ── Guards ──
{
  const src = file => fs.readFileSync(path.join(__dirname, '../src/features/football', file), 'utf8')
  eq(/import\('\.\.\/footballMatchDetail'\)/.test(src('api/espnApi.ts')), true, 'espnApi loads the summary\'s parser on demand …')
  eq(/from '\.\.\/footballMatchDetail'/.test(src('api/espnApi.ts').replace(/^import type .*$/gm, '')), false, '… and never statically (it would join the page\'s first download)')
  const dir = path.join(__dirname, '../src/features/football')
  const files = []
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))))
  walk(dir)
  const statics = files.filter(f => !/footballMatchDetail\.ts$/.test(f) && /^import (?!type )[^\n]*footballMatchDetail'/m.test(fs.readFileSync(f, 'utf8')))
  eq(statics.map(f => path.relative(dir, f)), [], 'every other file imports only its types')
  const popup = src('modals/FootballEntityModals.tsx') + src('components/MatchStats.tsx')
  eq(/dangerouslySetInnerHTML/.test(popup), false, 'the popup draws ESPN\'s text as text')
  eq(/href=\{(?!espnUrl)/.test(popup), false, 'no link is built from the answer (the club\'s checked ESPN page aside)')
}

// ── The line-up's number box: a three-digit number, and a browser without the `lh` unit ──
{
  const { isWideNumber } = require('../src/features/football/footballView.ts')
  const src = fs.readFileSync(path.join(__dirname, '../src/features/football/modals/FootballEntityModals.tsx'), 'utf8')
  // Every number the parser lets through, by length: the box (two digits wide) holds it, or its row sizes the box to it.
  const c = copy(fx('summary'))
  const people = c.rosters[0].roster
  ;['7', '87', '100', '999', '1000'].forEach((jersey, i) => { people[i].jersey = jersey })
  const parsed = D.parseMatchDetail(c).lineups[0].starters.slice(0, 5).map(p => p.number)
  eq(parsed, ['7', '87', '100', '999', null], 'the parser lets one to three digits through')
  eq(parsed.map(isWideNumber), [false, false, true, true, false], 'one and two digits fit the box; a three-digit number is wider than it (no number: the box as it is)')
  eq(/const wide = isWideNumber\(p\.number\)/.test(src)
    && /className=\{cx\('relative shrink-0 text-right tabular-nums text-fg-muted', wide \? cx\('whitespace-nowrap', minute != null && 'pl-2'\) : 'w-6'\)\}/.test(src), true,
  'the fixed box is for a number that fits it; a wider one takes its own width on one line (a card never breaks onto a second) — with the arrow\'s room beside it when there is an arrow')
  // The arrow hangs half out of the box's left end; the room beside a wide number must be more than its inner half.
  const hang = /'absolute -left-(\d+(?:\.\d+)?) top-1\/2 h-3 w-(\d+(?:\.\d+)?) -translate-y-1\/2'/.exec(src)
  const arrow = { out: Number(hang?.[1]), width: Number(hang?.[2]), room: Number(/minute != null && 'pl-(\d+(?:\.\d+)?)'/.exec(src)?.[1]) }
  eq([arrow.out, arrow.width, arrow.room, arrow.room > arrow.width - arrow.out], [1.5, 3, 2, true], 'the arrow reaches 6 px into the box (12 px wide, 6 px out); a wide number starts 8 px in — they never touch')
  // The minute beside the name needs `lh` (one line's height, Safari 16.4): without it the minute is not shown at all.
  eq(/className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 overflow-hidden supports-\[height:1lh\]:h-\[1lh\]"/.test(src)
    && /className="hidden text-meta tabular-nums text-fg-muted supports-\[height:1lh\]:@\[13rem\]:inline"/.test(src), true,
  'the name\'s line is one row high and the minute shown only where the browser knows `lh`; elsewhere the minute stays hidden, so it can never wrap onto a second, visible line')
  eq(/(?<!supports-\[height:1lh\]:)h-\[1lh\]|(?<!supports-\[height:1lh\]:)@\[13rem\]:inline/.test(src), false, '…neither is used outside that test')
  eq(/aria-label=\{`\$\{p\.off != null \? 'Went off' : 'Came on'\} \$\{minute\}`\.trim\(\)\}/.test(src), true, '…and the arrow still says the minute aloud everywhere')
}

console.log(`verify-football-match: ${n} checks passed`)
