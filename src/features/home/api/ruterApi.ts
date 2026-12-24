// EnTur JourneyPlanner v3 GraphQL + the geocoder v3 (enturGeocoder.ts)
// Docs: docs/integrations/entur.md
// ET-Client-Name is required — anonymous clients get aggressive rate limits.
import { fetchWithin, jsonOf } from '../../../shared/net/fetchWithin'
import { ENTUR_CLIENT, enturBusy, enturGate } from './enturClient'
import { GEOCODER_V3, geocoderQuery, parseGeocoderPlaces, type GeoFocus } from './enturGeocoder'

const JOURNEY  = 'https://api.entur.io/journey-planner/v3/graphql'

/**
 * The credit Entur's terms ask for (developer.entur.no/terms-of-service, read 22.12.2026): the data is open under NLOD,
 * and its use states that it comes from Entur, with a link to the licence.
 */
export const ENTUR_CREDIT = { what: 'Transit data', source: 'Entur', licence: 'NLOD', href: 'https://data.norge.no/nlod/en/2.0' } as const

// ─── Types ────────────────────────────────────────────────────────────────────

export type TransportMode = 'bus' | 'tram' | 'metro' | 'rail' | 'ferry' | 'foot' | 'water' | string

export interface StopResult {
  id:        string   // NSR:StopPlace:... for transit stops, or address provider id
  name:      string
  locality?: string   // city/municipality e.g. "Oslo"
  category?: string   // the stop's kinds in plain words: "Train station, Bus stop" (enturGeocoder.stopKinds)
  layer?:    string   // 'venue' = transit stop, 'address' / 'street' = address
  lat?:      number
  lon?:      number
}

// A live service disruption/alert on a line — verified live against EnTur's
// schema (Line.situations) before use. `severity` is EnTur's own Severity enum
// (unknown/noImpact/verySlight/slight/normal/severe/verySevere/undefined).
export interface Situation {
  summary:  string
  severity: string
}

interface RawMultilingualString { value: string; language?: string }
interface RawSituation { summary: RawMultilingualString[]; severity?: string | null }

// Prefers an English entry (falls back to whichever the feed sent first) —
// EnTur situations are usually authored in Norwegian with an English pair.
function firstText(strs?: RawMultilingualString[] | null): string | null {
  if (!strs || strs.length === 0) return null
  return (strs.find(s => s.language === 'en') ?? strs[0]).value
}

// Ask AI's bus and train tool reads the same field with the same pick (English first, else the first):
// supabase/claude-src/transit-lookup.ts `lineNotices`. Change the rule in both places together.
function mapSituations(raw?: RawSituation[] | null): Situation[] {
  return (raw ?? [])
    .map(s => ({ summary: firstText(s.summary), severity: s.severity ?? 'unknown' }))
    .filter((s): s is Situation => !!s.summary)
}

/**
 * One call of a vehicle's run, as the Journey Planner names it: what Entur's Vehicle Positions is asked with
 * (docs/integrations/entur.md → Vehicle Positions). Passed on as Entur sent it; api/vehicleRules.ts checks it.
 */
export interface JourneyCall {
  id?:       unknown   // serviceJourney.id
  date?:     unknown   // the call's operating day, YYYY-MM-DD
  position?: unknown   // stopPositionInPattern: 0 for the run's first stop
  quayId?:   unknown   // the quay this call is at
}

export interface Departure {
  line:              string
  transport:         string
  destination:       string          // destinationDisplay.frontText — primary direction indicator
  aimed:             string          // ISO datetime
  expected:          string          // ISO datetime
  realtime:          boolean
  quayId?:           string          // raw NSR quay id — matches saved favorites' quay_id for scoping
  quayCode?:         string
  quayName?:         string
  quayDescription?:  string          // e.g. "mot Oslo"
  lineColour?:       string          // hex without #, from line.presentation.colour
  lineTextColour?:   string          // hex without #, from line.presentation.textColour
  situations:        Situation[]     // active disruptions/alerts on this line, if any
  journey?:          JourneyCall     // which vehicle run this is, for the popup's vehicle lookup
}

export interface TripLeg {
  mode:             string          // TransportMode
  duration:         number          // seconds
  distance:         number          // meters
  from:             string          // fromPlace.name
  to:               string          // toPlace.name
  // present only on transit legs (not foot):
  line?:            string          // publicCode
  lineName?:        string          // line.name
  destination?:     string          // destinationDisplay.frontText
  departure?:       string          // expected departure ISO
  aimed?:           string          // aimed departure ISO
  realtime?:        boolean
  quayCode?:        string
  quayName?:        string
  quayDescription?: string
  arrivalTime?:     string          // expected arrival at toPlace ISO
  lineColour?:      string          // hex without #, from line.presentation.colour
  lineTextColour?:  string          // hex without #, from line.presentation.textColour
  situations?:      Situation[]     // active disruptions/alerts on this line, if any
  journey?:         JourneyCall     // which vehicle run this ride is, at the stop where you get on
}

export interface TripPattern {
  duration:     number              // seconds, total journey
  walkDistance: number              // meters, total walking
  departure:    string              // ISO, expected start
  arrival:      string              // ISO, expected end
  legs:         TripLeg[]
}

// A route endpoint: either a saved stop or the user's live coordinates.
// Coordinates are never stored — used only as a temporary trip query input.
export type TransitPlace =
  | { kind: 'stop';   id: string; name: string }
  | { kind: 'coords'; lat: number; lon: number; name: string }

// ─── Constants ────────────────────────────────────────────────────────────────

export const TRANSPORT_ICON: Record<string, string> = {
  bus: '🚌', tram: '🚊', metro: '🚇', rail: '🚂',
  ferry: '⛴', water: '⛴', foot: '🚶',
}

// ─── GraphQL helper ───────────────────────────────────────────────────────────

/** `variables`: values that are input (a saved stop's id) travel here, never inside the query's text. */
async function gql(query: string, variables?: Record<string, unknown>): Promise<unknown> {
  enturGate('journey')
  const res = await fetchWithin(15_000, 'Entur', JOURNEY, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', 'ET-Client-Name': ENTUR_CLIENT },
    body:    JSON.stringify({ query, variables }),
  })

  if (res.status === 429) throw enturBusy('journey')
  if (!res.ok) throw new Error(`EnTur ${res.status}`)

  const json = await jsonOf('Entur', res) as { data?: unknown; errors?: { message: string }[] }

  // GraphQL returns HTTP 200 even for schema errors; errors coexist with partial data
  if (json.errors?.length) {
    const msg = json.errors.map(e => e.message).join(' | ')
    throw new Error(msg)
  }

  return json.data
}

// ─── Stop search ──────────────────────────────────────────────────────────────

// Stops and places in Norway; a place that isn't a stop is kept only with
// coordinates (a trip can start or end there).
export async function searchStops(query: string, focus?: GeoFocus): Promise<StopResult[]> {
  enturGate('geocoder')
  const res = await fetchWithin(15_000, 'Entur', `${GEOCODER_V3}?${geocoderQuery(query, 15, focus)}`, { headers: { 'ET-Client-Name': ENTUR_CLIENT } })

  if (res.status === 429) throw enturBusy('geocoder')
  if (!res.ok) throw new Error(`Geocoder ${res.status}`)

  return parseGeocoderPlaces(await jsonOf('Entur', res))
}

// ─── Nearby stops (geolocation) ───────────────────────────────────────────────

export interface NearbyStop {
  id:       string
  name:     string
  distance: number   // meters
}

// EnTur's `nearest` root query (verified live against the v3 schema — returns a
// Relay-style connection: edges[].node.{distance, place}). Used to suggest real
// stops around the user's actual location without them typing anything.
export async function fetchNearestStops(lat: number, lon: number, maxDistanceM = 1000, maxResults = 6): Promise<NearbyStop[]> {
  const data = await gql(`{
    nearest(
      latitude: ${lat}
      longitude: ${lon}
      maximumDistance: ${maxDistanceM}
      maximumResults: ${maxResults}
      filterByPlaceTypes: [stopPlace]
    ) {
      edges {
        node {
          distance
          place { id ... on StopPlace { name } }
        }
      }
    }
  }`) as {
    nearest: {
      edges: { node: { distance: number; place: { id: string; name?: string } } }[]
    } | null
  }

  return (data.nearest?.edges ?? [])
    .filter(e => e.node.place?.id && e.node.place?.name)
    .map(e => ({ id: e.node.place.id, name: e.node.place.name!, distance: Math.round(e.node.distance) }))
}

// ─── A stop's position ────────────────────────────────────────────────────────

// A stop's id is input (a saved row, a search result): only an exact NSR stop place id is ever sent, and it travels
// as a GraphQL variable — the three questions below are constants (`$id: String!`, checked live 23.12.2026: the same
// answers as with the id written into the text).
const STOP_PLACE_ID = /^NSR:StopPlace:\d+$/

const STOP_POSITION_QUERY = 'query($id: String!) { stopPlace(id: $id) { latitude longitude } }'

// A saved stop keeps only its NSR id, so "a trip starting within 300 m of Work" asks EnTur where the stop is
// (`stopPlace(id) { latitude longitude }`, checked live 07.12.2026). The answer is input too: a real latitude and
// longitude, else null.
export async function fetchStopPosition(stopId: string): Promise<{ lat: number; lon: number } | null> {
  if (!STOP_PLACE_ID.test(stopId)) return null
  const data = await gql(STOP_POSITION_QUERY, { id: stopId }) as {
    stopPlace?: { latitude?: unknown; longitude?: unknown } | null
  }
  const lat = data?.stopPlace?.latitude
  const lon = data?.stopPlace?.longitude
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon }
}

// ─── Stop quay directions ─────────────────────────────────────────────────────

export interface QuayDirectionHint {
  quayId:       string
  publicCode?:  string | null
  description?: string | null   // official platform signage text, e.g. "Retning øst" — shown as-is (it's what's physically printed at the stop), NOT translated
  destinations: string[]        // every distinct destination (frontText) actually served from this quay — a quay can serve more than one line/direction, so this is a list, not a single guess
  lines:        string[]        // line codes serving this quay e.g. ["31", "32"]
}

// Plain-language label for a quay/direction — used everywhere a quay needs to
// be shown to the user, so the wording stays consistent. Real bug this fixes:
// the previous version only kept the FIRST destination seen for a quay (as a
// single "mot <frontText>" string in our own code, not from the API) — but one
// physical platform commonly serves several lines to DIFFERENT destinations
// (verified live: Jernbanetorget's platform D serves both a bus toward Helsfyr
// AND one toward Grorud T), so that single guess was sometimes just wrong, not
// just unclear. Also drops the literal Norwegian "mot" for an English "Toward".
export function quayLabel(hint: Pick<QuayDirectionHint, 'description' | 'destinations' | 'publicCode'>): string {
  const towards = hint.destinations.length > 0
    ? `Toward ${hint.destinations.slice(0, 2).join(', ')}${hint.destinations.length > 2 ? '…' : ''}`
    : null
  if (hint.description && towards) return `${hint.description} · ${towards}`
  if (hint.description) return hint.description
  if (towards) return towards
  return hint.publicCode ? `Platform ${hint.publicCode}` : 'This platform'
}

const STOP_DIRECTIONS_QUERY = `query($id: String!) {
    stopPlace(id: $id) {
      estimatedCalls(
        timeRange: 86400
        numberOfDepartures: 20
      ) {
        quay { id publicCode description }
        destinationDisplay { frontText }
        serviceJourney { line { publicCode } }
      }
    }
  }`

// Fetches direction hints for a stop without loading full departure times.
// Uses numberOfDeparturesPerLineAndDestinationDisplay:1 to get one call per
// unique line+direction combo — much lighter than fetching all departures.
// An id that is no NSR stop place (an address favourite) has no directions: nothing is asked.
export async function fetchStopDirections(stopId: string): Promise<QuayDirectionHint[]> {
  if (!STOP_PLACE_ID.test(stopId)) return []
  const data = await gql(STOP_DIRECTIONS_QUERY, { id: stopId }) as {
    stopPlace: {
      estimatedCalls: {
        quay?: { id?: string; publicCode?: string; description?: string } | null
        destinationDisplay?: { frontText?: string } | null
        serviceJourney?:     { line?: { publicCode?: string } | null } | null
      }[]
    } | null
  }

  const calls   = data.stopPlace?.estimatedCalls ?? []
  const byQuay  = new Map<string, QuayDirectionHint>()

  for (const call of calls) {
    const quay      = call.quay
    const lineCode  = call.serviceJourney?.line?.publicCode
    const frontText = call.destinationDisplay?.frontText
    if (!quay?.id) continue

    if (!byQuay.has(quay.id)) {
      byQuay.set(quay.id, {
        quayId:       quay.id,
        // `|| null`: publicCode arrives as an empty string (not null) at
        // roadside stops — normalize so label logic treats it as absent.
        publicCode:   quay.publicCode || null,
        description:  quay.description || null,
        destinations: frontText ? [frontText] : [],
        lines:        lineCode ? [lineCode] : [],
      })
    } else {
      const existing = byQuay.get(quay.id)!
      if (lineCode && !existing.lines.includes(lineCode)) existing.lines.push(lineCode)
      if (frontText && !existing.destinations.includes(frontText)) existing.destinations.push(frontText)
    }
  }

  return [...byQuay.values()]
}

// ─── Departures ───────────────────────────────────────────────────────────────

const DEPARTURES_QUERY = `query($id: String!, $n: Int!) {
    stopPlace(id: $id) {
      name
      estimatedCalls(timeRange: 72100, numberOfDepartures: $n) {
        realtime
        date
        stopPositionInPattern
        aimedDepartureTime
        expectedDepartureTime
        destinationDisplay { frontText }
        quay { id publicCode name description }
        serviceJourney {
          id
          line {
            publicCode
            transportMode
            presentation { colour textColour }
            situations { summary { value language } severity }
          }
        }
      }
    }
  }`

export async function fetchDepartures(
  stopId: string,
  count?: number,
): Promise<{ stopName: string; departures: Departure[] }> {
  // The answer an id that is no stop always got — now without asking.
  if (!STOP_PLACE_ID.test(stopId)) throw new Error(`Stop not found: ${stopId}`)
  const data = await gql(DEPARTURES_QUERY, { id: stopId, n: count ?? 12 }) as {
    stopPlace: {
      name: string
      estimatedCalls: {
        realtime:              boolean
        date?:                 unknown
        stopPositionInPattern?: unknown
        aimedDepartureTime:    string
        expectedDepartureTime: string
        destinationDisplay:    { frontText: string }
        quay?: { id?: string; publicCode?: string; name?: string; description?: string }
        serviceJourney:        {
          id?: unknown
          line: {
            publicCode: string
            transportMode: string
            presentation?: { colour?: string; textColour?: string } | null
            situations?: RawSituation[] | null
          }
        }
      }[]
    } | null
  }

  if (!data.stopPlace) throw new Error(`Stop not found: ${stopId}`)

  // Filter out any malformed calls so one bad item doesn't crash the whole widget
  const departures: Departure[] = (data.stopPlace.estimatedCalls ?? [])
    .filter(c => c.serviceJourney?.line?.publicCode && c.expectedDepartureTime)
    .map(c => ({
      line:              c.serviceJourney.line.publicCode,
      transport:         c.serviceJourney.line.transportMode,
      destination:       c.destinationDisplay.frontText,
      aimed:             c.aimedDepartureTime,
      expected:          c.expectedDepartureTime,
      realtime:          c.realtime,
      quayId:            c.quay?.id,
      // `|| undefined`: EnTur returns publicCode as an EMPTY STRING (not null)
      // at plain roadside stops (verified live at a roadside stop) — let that leak
      // through and every "is there a code?" check downstream misbehaves.
      quayCode:          c.quay?.publicCode || undefined,
      quayName:          c.quay?.name || undefined,
      quayDescription:   c.quay?.description || undefined,
      lineColour:        c.serviceJourney.line.presentation?.colour,
      lineTextColour:    c.serviceJourney.line.presentation?.textColour,
      situations:        mapSituations(c.serviceJourney.line.situations),
      journey:           { id: c.serviceJourney.id, date: c.date, position: c.stopPositionInPattern, quayId: c.quay?.id },
    }))

  return { stopName: data.stopPlace.name, departures }
}

// ─── Trip planner ─────────────────────────────────────────────────────────────

// Builds the GraphQL `from`/`to` input depending on whether it's a stop or coords.
// These two write a place into the question's text (variables need Entur's input types checked live first), so
// each value is checked here, at the last line before it becomes GraphQL: an id only in the exact shape of an NSR
// id (`NSR:<Type>:<digits>` — a stop place, a quay, a group of stop places), a coordinate only as a finite number.
// Anything else is refused with the app's own words and nothing is asked.
const TRIP_PLACE_ID = /^NSR:[A-Za-z]+:\d+$/
const TRIP_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/
const tripRefused = () => new Error('This place cannot be used for a trip search')
function tripId(id: unknown): string {
  if (typeof id !== 'string' || !TRIP_PLACE_ID.test(id)) throw tripRefused()
  return id
}
function tripNumber(n: unknown, min: number, max: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw tripRefused()
  return n
}
function gqlPlace(p: TransitPlace): string {
  if (p.kind === 'stop') return `{ place: "${tripId(p.id)}" }`
  return `{ coordinates: { latitude: ${tripNumber(p.lat, -90, 90)}, longitude: ${tripNumber(p.lon, -180, 180)} } }`
}

// Builds one `TripViaLocationInput` entry — verified live against EnTur's schema
// (TripVisitViaLocationInput for a stop, a plain coordinate for GPS). A via point
// is a "pass through here" waypoint, not a from/to endpoint, so it uses its own
// input shape rather than reusing gqlPlace's `{place}`/`{coordinates}` wrapper.
function gqlViaLocation(p: TransitPlace): string {
  if (p.kind === 'stop') {
    return `{ visit: { stopLocationIds: ["${tripId(p.id)}"] } }`
  }
  return `{ visit: { coordinate: { latitude: ${tripNumber(p.lat, -90, 90)}, longitude: ${tripNumber(p.lon, -180, 180)} } } }`
}

// Personal trip-planning preferences (see useTravelProfile) — all optional so
// existing call sites (and a user with no profile set) are unaffected.
export interface TripPreferences {
  walkSpeed?:            number    // m/s — verified live arg on `trip`
  maximumTransfers?:     number | null
  wheelchairAccessible?: boolean
}

export async function fetchTrips(
  from:       TransitPlace,
  to:         TransitPlace,
  count?:     number,
  dateTime?:  string,   // ISO 8601 — omit for "depart now"
  arriveBy?:  boolean,  // EnTur v3: arriveBy — treat dateTime as arrival target
  prefs?:     TripPreferences,
  via?:       TransitPlace[],  // optional intermediate waypoint(s) — Via tab
): Promise<TripPattern[]> {
  const n    = Math.trunc(tripNumber(count ?? 5, 1, 50))
  if (dateTime && !TRIP_TIME.test(dateTime)) throw tripRefused()
  const dtArg = dateTime ? `\n      dateTime: "${dateTime}"` : ''
  const abArg = arriveBy  ? `\n      arriveBy: true`         : ''
  const wsArg = prefs?.walkSpeed != null ? `\n      walkSpeed: ${tripNumber(prefs.walkSpeed, 0.1, 10)}` : ''
  const mtArg = prefs?.maximumTransfers != null ? `\n      maximumTransfers: ${Math.trunc(tripNumber(prefs.maximumTransfers, 0, 20))}` : ''
  const waArg = prefs?.wheelchairAccessible ? `\n      wheelchairAccessible: true` : ''
  const viaArg = via && via.length > 0
    ? `\n      via: [${via.map(gqlViaLocation).join(', ')}]`
    : ''
  const data = await gql(`{
    trip(
      from: ${gqlPlace(from)}
      to:   ${gqlPlace(to)}
      numTripPatterns: ${n}${dtArg}${abArg}${wsArg}${mtArg}${waArg}${viaArg}
    ) {
      tripPatterns {
        duration
        streetDistance
        expectedStartTime
        expectedEndTime
        legs {
          mode
          duration
          distance
          fromPlace { name }
          toPlace   { name }
          line {
            publicCode
            name
            transportMode
            presentation { colour textColour }
            situations { summary { value language } severity }
          }
          fromEstimatedCall {
            date
            stopPositionInPattern
            serviceJourney { id }
            quay { id publicCode name description }
            aimedDepartureTime
            expectedDepartureTime
            realtime
            destinationDisplay { frontText }
          }
          toEstimatedCall {
            quay { publicCode name }
            expectedArrivalTime
          }
        }
      }
    }
  }`) as {
    trip: {
      tripPatterns: {
        duration:          number | null
        streetDistance:    number | null
        expectedStartTime: string
        expectedEndTime:   string
        legs: {
          mode:     string
          duration: number | null
          distance: number | null
          fromPlace: { name: string }
          toPlace:   { name: string }
          line?: { publicCode: string; name: string; transportMode: string; presentation?: { colour?: string; textColour?: string } | null; situations?: RawSituation[] | null } | null
          fromEstimatedCall?: {
            date?: unknown
            stopPositionInPattern?: unknown
            serviceJourney?: { id?: unknown } | null
            quay?: { id?: unknown; publicCode?: string; name?: string; description?: string } | null
            aimedDepartureTime:    string
            expectedDepartureTime: string
            realtime:              boolean
            destinationDisplay:    { frontText: string }
          } | null
          toEstimatedCall?: {
            quay?: { publicCode?: string; name?: string } | null
            expectedArrivalTime: string
          } | null
        }[]
      }[]
    }
  }

  return (data.trip?.tripPatterns ?? [])
    .filter(p => p.expectedStartTime && p.legs?.length)
    .map(p => ({
    duration:     p.duration     ?? 0,
    walkDistance: p.streetDistance ?? 0,
    departure:    p.expectedStartTime,
    arrival:      p.expectedEndTime,
    // Skip any leg missing required fields so one bad leg doesn't crash the card
    legs: p.legs.filter(l => l.mode && l.fromPlace && l.toPlace).map(l => {
      const leg: TripLeg = {
        mode:     l.mode,
        duration: l.duration ?? 0,
        distance: l.distance ?? 0,
        from:     l.fromPlace.name,
        to:       l.toPlace.name,
      }
      if (l.line) {
        leg.line          = l.line.publicCode
        leg.lineName      = l.line.name
        leg.lineColour    = l.line.presentation?.colour
        leg.lineTextColour = l.line.presentation?.textColour
        leg.situations    = mapSituations(l.line.situations)
      }
      if (l.fromEstimatedCall) {
        leg.destination      = l.fromEstimatedCall.destinationDisplay.frontText
        leg.departure        = l.fromEstimatedCall.expectedDepartureTime
        leg.aimed            = l.fromEstimatedCall.aimedDepartureTime
        leg.realtime         = l.fromEstimatedCall.realtime
        leg.quayCode         = l.fromEstimatedCall.quay?.publicCode
        leg.quayName         = l.fromEstimatedCall.quay?.name
        leg.quayDescription  = l.fromEstimatedCall.quay?.description
        const call = l.fromEstimatedCall
        leg.journey = { id: call.serviceJourney?.id, date: call.date, position: call.stopPositionInPattern, quayId: call.quay?.id }
      }
      if (l.toEstimatedCall) {
        leg.arrivalTime = l.toEstimatedCall.expectedArrivalTime
      }
      return leg
    }),
  }))
}

