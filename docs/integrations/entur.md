# Entur (Ruter data)

Checked: 26.10.2026 against Entur's developer portal (developer.entur.no → Geocoder → "Migration from v2 to v3", and the Journey Planner page) and one live answer per search kind, saved trimmed in `scripts/fixtures/entur/`. Re-checked 23.11.2026 for the Ask AI tool (below): the header and endpoint pages, and one live answer each for departures, a trip and a nearest-stop question (`journey-departures.json`, `journey-trip.json`). Re-checked 24.11.2026 for the stop kinds: `stopPlaceTypes` on live answers for Oslo S, Oslo lufthavn, Aker brygge, Holmenkollen, Bergen busstasjon, Fløibanen, Moss ferjekai and Oslo bussterminal (the table below). Re-checked 22.12.2026 against Entur's new developer portal (developer.entur.no: Getting started, Open services, Journey Planner and its Rate Limiting page, Geocoder and its migration guide, Vehicle Positions, Mobility, Transit Data, Emissions Calculator, Terms of service), the old portal's news list, and one live answer each from the geocoder and the Journey Planner for Jernbanetorget, sent under a generic client name — what was confirmed and what is new is the Log's first entry. Not re-checked that day: the stop kinds table, a trip answer, the nearest-stop question. Checked again the same day for the vehicle line, the search's focus point and the 429 rule (Vehicle Positions' page and live schema, the Real-Time Data page's table of feeds, the geocoder's migration guide, and the live answers named in "Vehicle Positions" and "Nearby places first" below, all sent under a generic client name).

Three Entur services feed Home's transit card, Settings → Places and the assistant's trip planning: the **Journey Planner** (GraphQL: departures, trips, nearest stops), the **geocoder** (place search: a typed name → stops and places) and, in the transit popup only, **Vehicle Positions** (GraphQL: where a departure's vehicle is — its own section below). This page covers the geocoder in full; the Journey Planner's GraphQL fields are verified live by introspection before code reads them (`.claude/rules/home.md`) and described in `docs/features/home.md` (Transit).

## How we authenticate
No key. Every request sends `ET-Client-Name: lasciviens-project-daily` (Entur's `<company>-<application>` form); anonymous clients get much lower rate limits. The browser calls Entur directly; since 23.11.2026 the `claude` function calls the same two services for Ask AI's `get_transit` tool (see "Ask AI" below).

Checked 23.11.2026 on Entur's own pages (developer.entur.org → Authentication, and the Journey Planner page): the header is required ("all consumers identify themselves by using the header `ET-Client-Name`"), its form is `<company>-<application>`, and Entur "will deploy strict rate-limiting policies on API-consumers who do not identify with a header" and "reserves the right to block unidentified consumers". Those two pages give **no numbers** (Entur's Rate Limiting page does: the next paragraph). A live answer showed the real limit for our name: `rate-limit-allowed: 1000`, `rate-limit-range: "per-minute"` (headers `rate-limit-used` / `rate-limit-available` on every answer). One endpoint: `POST https://api.entur.io/journey-planner/v3/graphql`, a JSON body with `query` and an optional `variables` object.

**Rate limits in Entur's own numbers** (read 22.12.2026: https://developer.entur.no/docs/open-services/journey-planner/rate-limiting, last modified 30.03.2026 — the 23.11.2026 check missed this page). The Journey Planner has two policies, each with a quota (requests a minute) and a spike arrest (requests a second): a client named with `ET-Client-Name` gets **500 trip requests a minute** (150 a second) and **1000 other requests a minute** (200 a second); an unnamed client 30 and 60 a minute (2 and 20 a second); partners have their own. Over a limit the answer is HTTP 429. Entur's retry rule: "Clients should NOT implement a retry policy for quota violations" — wait until the answer's `Rate-Limit-Expiry-Time`; a careful retry is fine only after a spike arrest (those answers carry `Spike-Allowed` / `Spike-Range` instead of the quota headers). The page covers the Journey Planner only: the geocoder's limit is known from its live headers alone (`rate-limit-allowed: 1000`, `rate-limit-range: "per-minute"`, 22.12.2026). Seen live the same day, under a generic client name: a departures question answered `rate-limit-allowed: 2000`, `rate-limit-range: PT2M` (the same 1000 a minute, counted over two minutes). What the app does with a 429 (since 22.12.2026, `api/enturClient.ts`, `scripts/verify-entur-quota.cjs`): every Entur read in the browser throws one error, `EnturBusy`, with the message the screens already showed ("Rate limited — wait a moment and try again"), and **no 429 is retried**: departures and trips keep the app's one retry for any other error (`enturRetry`), and the nearby-stops, stop-search, stop-directions, stop-position and vehicle reads never retried anything (`retry: false`). A page in a browser cannot tell a quota 429 from a spike arrest, nor read when the quota ends: Entur's answers carry no `Access-Control-Expose-Headers` (seen live 22.12.2026 on the Journey Planner, the geocoder and Vehicle Positions), so `Rate-Limit-Expiry-Time` and `Spike-Allowed` are hidden from it. So the two reads that repeat by themselves — the departures board (every minute) and the vehicle line (twice a minute) — wait one whole quota window, 2 minutes, before they ask again after a 429 (`enturPace`, `ENTUR_QUOTA_WAIT_MS`: the window on live answers, `rate-limit-range: PT2M`). A person's own tap on Retry still asks at once. Before that day departures and trips were asked once more a second after a 429.

## Endpoints we call
| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `GET https://api.entur.io/geocoder/v3/autocomplete?q=…&lang=no&limit=N&layers=stopPlace,address,street,poi,place&countries=no` — plus `&lat=…&lon=…` when the phone's own position is known ("Nearby places first" below) | `ruterApi.searchStops` (limit 15) | each stop search (the transit card, Settings → Places, and the Add sheet's Place — 186, 03.11.2026, the same query) | 1000 a minute on live answers; a 429 says "Rate limited — wait a moment and try again" |
| `POST https://api.entur.io/journey-planner/v3/graphql` | `ruterApi` (`gql`) | departures, trips, nearest stops, a saved stop's position (`fetchStopPosition`) | 500 trip requests and 1000 other requests a minute for a named client (Entur's Rate Limiting page, above); a 429 says "Rate limited — wait a moment and try again" |
| `POST https://api.entur.io/realtime/v2/vehicles/graphql` | `vehicleApi.fetchVehicles` — two questions a refresh: `vehicles` for the runs on screen, then `timetables` for those of them without a vehicle (6 at most) | only while the transit popup shows departures or trips: once when they appear, then every 30 s; never from Home's card, never in the background | none published (the Rate Limiting page covers the Journey Planner only) and no limit headers on its answers; a 429 is treated as above |

The query is built in one place, `geocoderQuery` in `src/features/home/api/enturGeocoder.ts` (`scripts/verify-entur-geocoder.cjs` checks it).

## Vehicle Positions (22.12.2026)
What the owner asked (22.12.2026): "Also do a check for api and integrations if there some sort of updates or New features we can use add them and update the files". The check found this service; of the options the lead then offered, the owner picked "Where the bus is" for Home (the option's text was the lead's: "Where the bus is — EnTur live vehicle positions: where your bus is now and its delay, in the transit popup. Also ranks nearby stops first in stop search.") and said "You can go for rest." What it shows and where: `docs/features/home.md` → Transit → "Where the bus is".

**Read this first — Ruter is not in the feed.** Entur's Real-Time Data page (https://developer.entur.no/open-data/realtime, "Available data streams") lists, per operator, which feeds it delivers: the row "RUT | Oslo region (Ruter)" has SIRI ET, SIRI SX, trip updates and service alerts, and **no SIRI VM and no vehicle positions**. Live on 22.12.2026 at 17:23 and 17:28 Oslo time (a Tuesday): `vehicles(codespaceId: "RUT")` answered an empty list both times, while the same question for `ATB` answered 422 vehicles, and a box around central Oslo held 28 vehicles of ten other operators (NBU Flybussen, BRA Brakar, VYG and VYX Vy, FLT Flytoget, FLI, OST, SJN, GOA, NWY). So for Ruter's buses, trams and metro there is no live vehicle; the live line shows for the operators that do send positions. (The Vehicle Positions page itself names RUT as an example codespace; the table and the live answers say otherwise.) What Entur does hold for a Ruter run is its estimated timetable — the same service's `timetables` query, where each passed stop is a call of `callType: "RECORDED"` with an `actualDepartureTime`. Since the owner's "A and B" the same day it is read as a second source for runs without a live vehicle: "The second source" below.

**How we identify ourselves:** `ET-Client-Name: lasciviens-project-daily`, as for the other two services ("requires the ET-Client-Name header for all requests", https://developer.entur.no/docs/open-services/vehicle-positions, last modified 27.10.2026). Open data under NLOD, no key. The request carries the runs' ids and days and nothing else: no session, no cookie, no position.

**A question, not a subscription.** The service offers both: a GraphQL query over `POST https://api.entur.io/realtime/v2/vehicles/graphql`, and subscriptions over `wss://api.entur.io/realtime/v2/vehicles/subscriptions` (the `graphql-ws` protocol; "the ET-Client-Name header must be included in the initial connection request"). A browser's `WebSocket` cannot set a request header, so a page could only connect unnamed — against Entur's rule that every request names its client — and a subscription pushes every position (a bus reports every few seconds; the schema's `bufferTime` defaults to 250) when the screen says "2 stops away", which changes about once a minute. So the app asks: one POST for all the runs on screen, when the list appears and then every 30 s while the popup shows it (`VEHICLES_INTERVAL_MS`). No WebSocket anywhere (`verify-entur-vehicles`).

**How a departure maps to a vehicle.** The Journey Planner's call names its run: `estimatedCalls { date stopPositionInPattern serviceJourney { id } quay { id } }` (a trip leg has the same under `fromEstimatedCall`). Vehicle Positions is asked by exactly that pair: `vehicles(serviceJourneyIdAndDates: [{ id, date }])`.

**The question (a constant, `VEHICLES_QUERY`; the runs are GraphQL variables, never pasted into the text):**
```graphql
query($runs: [ServiceJourneyIdAndDate]) {
  vehicles(serviceJourneyIdAndDates: $runs, maxDataAge: "PT3M") {
    serviceJourney { id date }
    lastUpdated
    vehicleStatus
    delay
    occupancyStatus
    monitoredCall { stopPointRef order vehicleAtStop }
  }
}
```
At most 12 runs a question (`MAX_RUNS`): the board's rows on screen (each line's next departure), or each shown trip's first ride, soonest first. `maxDataAge` ("maximum age of data as an ISO-8601 duration (e.g. PT1M)") leaves out a vehicle silent for 3 minutes: a finished run's vehicle stays in the feed for hours (seen: `vehicleStatus: "COMPLETED"`, `lastUpdated` an hour old).

**Fields we read (shapes seen live 22.12.2026; the schema by introspection the same day):**
| Field | Shape seen | Where it goes |
|---|---|---|
| `serviceJourney.id` / `.date` | `"NBU:ServiceJourney:b99eb57a-6b91-4b42-8ced-9b834c70b5af"`, `"2026-12-22"`; also `BRA:ServiceJourney:6169_260630061450255_1012`, `VYG:ServiceJourney:125_798107-R` | which run the vehicle is on; only `<3 letters>:ServiceJourney:<letters, digits, _ . : ->` and `YYYY-MM-DD` pass (`runAt`) |
| `lastUpdated` | `"2026-12-22T16:29:56Z"`, also with milliseconds | when the vehicle reported: the line's tooltip ("From the vehicle, reported 17:29"), and of two vehicles on one run the later wins (seen: two for one SJN train) |
| `vehicleStatus` | `"IN_PROGRESS"`, `"AT_ORIGIN"`, `"COMPLETED"`, `null` (most trains); the schema also has `ASSIGNED`, `CANCELLED`, `OFF_ROUTE` | `COMPLETED` / `CANCELLED`: the vehicle is ignored. `AT_ORIGIN`: it waits at its first stop and has no delay yet (seen: `delay: -600` there). `ASSIGNED` / `OFF_ROUTE`: no place is said |
| `delay` | a number of seconds, `350.0`, `-159.0`, `0.0` ("negative delay means ahead of schedule") | "5 min late" / "2 min early" from a full minute, cut to whole minutes |
| `occupancyStatus` | `"noData"` (20 of 28 in central Oslo), `"seatsAvailable"`, `"manySeatsAvailable"`; the schema's other values: `empty`, `fewSeatsAvailable`, `standingRoomOnly`, `standingAvailable`, `crushedStandingRoomOnly`, `full`, `notAcceptingPassengers` | how full, in words (`seatsWords`): Many seats · Seats free · Few seats · Standing only · Full · Not boarding; `noData` and an unlisted value say nothing |
| `monitoredCall.stopPointRef` | `"NSR:Quay:102016"` | the quay the vehicle is at or heading for |
| `monitoredCall.order` | `12` (a whole number from 1); `null` on a ferry | that stop's place on the run |
| `monitoredCall.vehicleAtStop` | `false` on the way, `true` standing there | at the stop, or heading for it |

Buses of NBU, BRA and NWY carried a `monitoredCall`; trains (VYG, FLT, SJN) and coaches (FLI, VYX) had `monitoredCall: null` — for them the line says the delay and how full, never a place.

**"N stops away" (`vehicleRules.stopsToGo`).** The vehicle's `order` counts stops from 1; the Journey Planner's `stopPositionInPattern` counts the same stops from 0. Seen live 22.12.2026: for 4 runs (NBU, BRA) a stop's `order` in the vehicle service was its Journey Planner position + 1, a vehicle's `monitoredCall.order` named the stop whose quay it gave (4 of 4), and the same + 1 held for 11 Ruter runs in the service's `timetables`. So the owner's stop is position + 1, and the stops left, counting the owner's, are that minus the vehicle's `order` (plus one while it is on its way to that stop): 0 is "At the stop", 1 "1 stop away", below 0 "Left the stop". Where the two numberings can be compared — the vehicle's stop is the owner's — the quays must agree as well; if they don't (or the owner's quay turns up under another number: a run that passes it twice) nothing is said about the place. Without an `order`, only the owner's own quay says anything (at it, or one stop away).

**Freshness.** What is shown is at most 3 minutes old by Entur's clock (`maxDataAge`) and the answer at most 90 s old (`READ_MAX_AGE_MS`): when the reads stop — no network, a 429's wait — the line goes away instead of staying on an old place. Nothing is kept on the device (`vehicles` in `NEVER_KEPT`).

**Deliberately unused:** `location`, `bearing`, `speed` and `progressBetweenStops` (the popup has no map, and a rider's words need the stop, not the point); `vehicleId`, `operator`, `codespace`, `line`, `originName` / `destinationName`, `direction`, `mode` (the departure already has them); `expiration`, `monitored`, `inCongestion` (seen `null` or `false`; nothing on screen needs them); `datedServiceJourney` (`null` for most operators); the `situations` query, the other filters (`boundingBox`, `codespaceId`, `lineRef`, `mode`, `vehicleId`) and every subscription.

### The second source: a run's recorded stops (22.12.2026)
The lead put the finding above to the owner with two options; the owner answered (22.12.2026): "A and B" — A: keep the vehicle line as built; B, in the lead's words: "Add a second source for Ruter. Entur also records each stop a Ruter vehicle has passed, which can give 'N stops away'. It isn't a real position…".

**The question (a constant, `RECORDS_QUERY`; the same endpoint and header; the runs as variables):**
```graphql
query($runs: [ServiceJourneyIdAndDate]) {
  timetables(serviceJourneyIdAndDates: $runs) {
    serviceJourney { id date }
    lastUpdated
    cancellation
    calls { order callType stopPoint { id } actualDepartureTime }
  }
}
```
Asked in the same refresh as `vehicles`, after it, and only for the runs that came back without a vehicle, the soonest 6 (`recordRunsAsked`, `MAX_RECORD_RUNS`). A run with a live vehicle never shows a record.

**Fields we read (live 22.12.2026, Jernbanetorget; trimmed in `scripts/fixtures/entur/timetables-v2.json`):**
| Field | Shape seen | Where it goes |
|---|---|---|
| `serviceJourney.id` / `.date` | `"RUT:ServiceJourney:cb2b888d8d2dc435e08d8104b28b4430"`, `"2026-12-22"` | which run (`runAt`) |
| `lastUpdated` | `"2026-12-22T17:22:05.935Z"`; a run not started: `"2026-12-22T16:53:00.394428Z"` | when the run last reported: the freshness rule below, and the tooltip |
| `cancellation` | `null` on every run seen | `true`: the run is left out |
| `calls[].order` | `1`, `2`, … (from 1, in order) | the stop's place on the run; the Journey Planner's `stopPositionInPattern` + 1 |
| `calls[].callType` | `"RECORDED"` for a stop the vehicle has left, `"ESTIMATED"` for one ahead | only a `RECORDED` call with a time counts |
| `calls[].stopPoint.id` | `"NSR:Quay:7202"` | the check that the numbering fits: the quay at the owner's number must be the owner's quay (23 of 23 Ruter runs) |
| `calls[].actualDepartureTime` | `"2026-12-22T16:28:26Z"` on a recorded call, `null` on an estimated one | when the vehicle left that stop: the time in the line |

**What it says, and what it doesn't.** A record is the last stop the vehicle was *recorded leaving* — not where it is. So the line states the record with its time and makes no claim about now: **"2 stops away at 17:26"** (when it left that stop it had two stops to go, the owner's included) or **"Left the stop at 17:26"**; its icon is a clock-with-arrow instead of the position mark, and its tooltip says "Its last recorded stop, not a live position". No delay and no seats come from a record (the board already shows the delay; Ruter's `occupancyStatus` was `noData`). A run with no recorded stop yet (not started) has no line.

**Never a stale record — the age limit (`RECORD_MAX_AGE_MS`): 60 seconds.** A run's records are shown only if the run reported (`lastUpdated`) at most 60 s before the answer was read; an older one shows nothing. Why 60 s, from the 21 Ruter runs with records in two live samples (17:28 and 18:22 Oslo time, each compared with its departure's expected time): the 16 runs that had reported within a minute (1–31 s) all fitted — their last recorded stop was the one before, or two before, with a departure 5–140 s away; of the 5 that hadn't, 4 were behind where they must have been (metro runs of lines 1, 2 and 4, silent for 70 s to 295 s: two to four stops back with their departure 14–73 s away) and one was right (a bus, silent for 110 s). The rule is by age alone; no transport mode is read. The age is judged by the device's clock against Entur's timestamp, so a phone whose clock is far off shows fewer lines, never older ones than its clock allows. Shown records also go away when the reads stop (the 90 s rule above).

**What one refresh costs.** The `vehicles` answer is small (about 300 bytes a vehicle; an empty list for a Ruter board). The `timetables` answer is not compressed and holds every stop of every run asked: seen live, **19.9 kB for 6 runs and 38.7 kB for 12 — about 3.3 kB a run**. With the cap of 6 runs a refresh is at most about 20 kB, every 30 s while the popup shows the list: about 40 kB a minute at a board with six or more Ruter departures, about 13 kB a refresh at a saved direction's four rows. Two requests a refresh, 4 to 6 a minute; nothing before the popup opens or after it closes.

**Traps.**
- A record lags most where it matters least to trust it: the metro's runs went silent for minutes while their trains kept moving. Hence the limit above.
- `actualArrivalTime` equals `actualDepartureTime` on Ruter's recorded calls, so a record cannot say "standing at the stop" — it is not asked for.
- A run that has not started has calls but none `RECORDED`, and an old `lastUpdated`.
- The filter answers an empty list, not an error, for a run without a vehicle — and for every Ruter run.
- The answers are not compressed and carry `cache-control: no-cache, no-store`; the question is kept small for that reason.
- The service worker's Entur rule (NetworkFirst, 2 minutes, `vite.config.ts`) answers GET only (workbox's default method), so this POST — like the Journey Planner's — is never served from its cache (`verify-entur-vehicles`).
- A `delay` can be large and still real (seen: 1986 s on a long-distance coach); over 12 hours is treated as no delay.
- Schema introspection: one `__schema` question was answered here without the Journey Planner's "bad faith" refusal.

**Limits:** none published for this service. The app's own: one request when a list appears and one every 30 s while it is on screen — 2 to 3 a minute, only with the popup open and the app in front.

## Ask AI: the `get_transit` tool (23.11.2026)
Called from the `claude` function (`supabase/claude-src/transit-lookup.ts`), only for the owner's own question, on both Ask AI and the phone's question. Two hosts, both constants in code: the journey planner above and `GET https://api.entur.io/geocoder/v3/autocomplete` (`q`, `lang=no`, `limit=5`, `layers=stopPlace,address,street,poi,place`, `countries=no`). Nothing else is ever fetched; a request refuses redirects, stops after 4 s and reads at most 400 000 characters.

**Questions asked (GraphQL variables only; each query text is a constant):**
| Question | Variables | Fields read |
|---|---|---|
| `stopPlace(id)` or `quay(id)` → `estimatedCalls(startTime, timeRange 6 h, numberOfDepartures 30, includeCancelledTrips: true)` | `id`, `n`, `start` (instant), `range` | `name`; per call `realtime`, `cancellation`, `aimedDepartureTime`, `expectedDepartureTime`, `destinationDisplay.frontText`, `quay.publicCode`, `serviceJourney.line.publicCode`, `.transportMode` and `.situations { summary { value language } }` |
| `trip(from, to, numTripPatterns 3, dateTime, arriveBy)` | `from`, `to` as `Location` (`{ place: id }` or `{ coordinates: { latitude, longitude } }`), `n`, `at`, `arriveBy` | per pattern `duration`, `expectedStartTime`, `expectedEndTime`; per leg `mode`, `duration`, `line.publicCode` and `line.situations { summary { value language } }`, `fromPlace.name`, `toPlace.name`, `fromEstimatedCall` (`cancellation`, `realtime`, `aimedDepartureTime`, `expectedDepartureTime`, `quay.publicCode`, `destinationDisplay.frontText`), `toEstimatedCall` (`expectedArrivalTime`) |
| `nearest(latitude, longitude, maximumDistance 600, maximumResults 1, filterByPlaceTypes: [stopPlace])` | `lat`, `lon`, `max` | `edges[0].node.distance`, `.place.id`, `.place.name` (a saved place with only a position asks for the nearest stop) |
| the geocoder (above) | `q` only | the first usable `features[]`: `properties.id`, `names.default`, `address.locality`, `geometry.coordinates` |

**Shapes seen live, 23.11.2026 (Jernbanetorget, `NSR:StopPlace:58366`):** an `estimatedCalls` entry is `{ realtime: true, cancellation: false, aimedDepartureTime: "2026-11-23T20:58:00+01:00", expectedDepartureTime: "…20:58:21+01:00", destinationDisplay: { frontText: "Kolsås" }, quay: { id: "NSR:Quay:7184", publicCode: "2", name: "Jernbanetorget" }, serviceJourney: { line: { publicCode: "3", transportMode: "metro" } } }`. A walking leg has `line: null`, `fromEstimatedCall: null`, and Entur names a coordinate end of the trip `Origin` / `Destination` (we show our own label instead). A trip with `dateTime` and `arriveBy: false` returns trips leaving at or after that time. An unknown stop id answers `{"data":{"stopPlace":null}}` with HTTP 200.

**What the model gets:** a short prepared text, never the answer: line, vehicle kind, destination, platform, times as `HH:MM` Oslo time (a date in front only when it is not the day asked about), delay or early minutes worked out by code as the difference of the two clocks cut to whole minutes (so a bus due 21:00 that leaves 20:59:30 is "1 min early (timetable 21:00)"), `CANCELLED`, "timetable only (no live data)" when `realtime` is false (never "on time": nothing was measured), and for a trip its total duration and changes. The disruption texts of the lines shown (`situations`, the same as Home's transit card) come as a `Notices` block: English text if there is one, else the first, one escaped line of at most 140 characters, repeats once, at most 3 and how many more. At most 8 departures, 3 trips, 8 legs a trip, and the whole result is cut at 6000 characters. Nothing Entur wrote in an error (HTTP body, GraphQL `errors`, a thrown message) is passed on: a failure is one of our own sentences.

**Deliberately unused (the Ask AI tool):** `severity` of a situation (Home shows it as a colour; the tool only needs the text), `presentation` colours, `streetDistance`, `via`, `walkSpeed`, wheelchair and transfer filters, `transportSubmode`, geocoder `categories` / `fareZones` / `transportModes`.

**Traps:** `trip` with `arriveBy: true` needs a time, so the tool refuses `arrive_by` without one. `estimatedCalls` is not sorted by one global time across quays the way a board is, so we sort by expected time ourselves and take the first 8 after the mode filter (we ask for 30 so a "train only" question is not starved by buses). A time at a clock change: an Oslo time that does not exist (the skipped hour) is refused, an ambiguous one takes the earlier instant. `includeCancelledTrips: true` must be asked for, or a cancelled departure silently disappears. The geocoder may answer an address or a place where a stop was meant: the answer names what was matched, and a stop id given as `NSR:StopPlace:<digits>` or `NSR:Quay:<digits>` skips the search.

**Rate:** one tool call is at most 4 requests (two places, then the question) and a chat answer has at most 8 tool calls a round, far under Entur's limits (500 trip requests and 1000 other requests a minute: "How we authenticate").

**Saved places:** `user_transit_stops` is read for the verified user only (`stop_id`, `stop_name`, `label`, `lat`, `lon`, `quay_id`, `is_default`; at most 100 rows). "home" / "work" match the label exactly, or a label that holds the word ("Home stop"); any other saved label matches exactly. Departures from a saved place use its saved platform when `quay_id` is exactly `NSR:Quay:<digits>`; a trip uses the stop. An empty `from` for departures is the row with `is_default = true`. A place with only a position asks `nearest` for the stop within 600 m, and the answer does not say how far it is.

**Size and time:** a request is cut at 4 s (2 s on the phone) and when the caller's signal aborts (the chat loop and the phone abort a tool's signal when its time is up, so nothing goes on after the answer has moved on); the answer is read as a stream and cut at 400 000 bytes (`Content-Length` is checked first).

**Privacy:** the owner's saved Home and Work reach Entur only as a stop id or a position (6 decimals); the result names them by label, never by position or distance, and no test or doc uses a real place (made-up: Jernbanetorget and Karl Johans gate 1, which are public).

## Fields we read and write
| Field | Shape seen (26.10.2026) | Where it goes |
|---|---|---|
| `features[].properties.id` | `NSR:StopPlace:58366` for a stop; `KVE:TopographicPlace:…`, `KVE:PostalAddress:…`, `OSM:TopographicPlace:…` otherwise | `GeoPlace.id`; an `NSR:StopPlace:<digits>` id makes it a stop (`layer: 'venue'`) |
| `properties.names.default` (fallback `names.display`) | `"Jernbanetorget"`, `"Karl Johans gate 1"` | `GeoPlace.name` |
| `properties.address.locality` (fallback `address.county`) | `"Oslo"` | `GeoPlace.locality` |
| `properties.layer` | `stopPlace`, `address`, `street`, `poi`, `place`, `groupOfStopPlaces` | `GeoPlace.layer`: a stop → `venue`; `street` → `street`; the others → `address` (the app's names since v1, so the screens didn't change) |
| `properties.stopPlaceTypes` | `["onstreetBus","onstreetTram","metroStation"]` (stops only) | `GeoPlace.category` in plain words (`stopKinds`, the table below): the two most important, joined with ", ": "Metro station, Tram stop" |
| `geometry.coordinates` | `[lon, lat]` (GeoJSON order) | `GeoPlace.lat` / `lon`; a place that isn't a stop is kept only with a point. An item's place keeps them (6 decimals) for Apple's map pin (`items/itemPlace.placeFromGeo`) |

**The work log (migration 222, 07.12.2026).** A trip planned to or from the saved Work place logs the work day (`docs/features/work.md` → Work log). It reads only what the planner already reads: `tripPatterns[].expectedEndTime` (the arrival: "went to job is when i arrive to work") for Going and `expectedStartTime` (the trip's start: "Left time is when the transport starts") for Leaving — ISO 8601 with an offset, as `TripPattern.arrival` / `departure`. Which trip goes to or from Work comes from the request the app sent (the saved Work stop's `NSR:StopPlace` id or an address favourite's coordinates), never from a leg's place names. The time is input: `home/workTrip.workTripRequest` takes only an ISO date-time no more than a day ahead, and `app_work_trip` checks again that it is on the named Oslo day and not more than a day ahead before it stores its Oslo HH:MM. Nothing about the trip is stored but that time. Since 225, with a Work repeat marked My job, the trip logs that repeat's day only (`docs/features/work.md` → My job).

**Leaving from near Work (07.12.2026).** A trip that starts at a position within 300 m of the saved Work place counts as leaving it (owner: "Yes, within ~300 m"). A saved stop keeps only its NSR id, so `ruterApi.fetchStopPosition` asks `{ stopPlace(id: "NSR:StopPlace:…") { latitude longitude } }` — only for an id that is exactly `NSR:StopPlace:<digits>` (the saved row is input), and only while the trip starts from a position. Checked live 07.12.2026: Jernbanetorget (`NSR:StopPlace:58366`) answers `{"stopPlace":{"latitude":59.911898,"longitude":10.75038}}` (plain numbers, WGS84 degrees). The answer is input: kept only as two finite numbers within ±90 / ±180, else no position (no Leaving by distance). Never kept on the device (`stop-position` in `NEVER_KEPT`).

Nothing is written to Entur. Saved stops (`user_transit_stops`) keep their `NSR:StopPlace` ids, which v3 did not change.

## Stop kinds (`stopPlaceTypes` → words)
The search list shows a stop's town and kinds ("Oslo · Train station, Bus stop"), never Entur's codes (owner, 24.11.2026: the list showed "onstreetBus, railStation"). This table is the source of truth: `STOP_KIND` in `enturGeocoder.ts` holds the same rows in the same order (the order the words are shown), and `verify-entur-geocoder` compares the two. A code not on it (and `other`) is dropped, so a stop with only those shows its town alone. At most the first two words are shown (a phone's list has room for two): Oslo lufthavn reads "Airport, Train station". A trimmed live answer for Oslo S and Oslo lufthavn is `scripts/fixtures/entur/geocoder-v3-stop-kinds.json`. The values are NeTEx's stop types; "live" marks the ones seen in an answer on 24.11.2026, the others are from the same list and not yet seen.

| Code | Shown as | Seen |
|---|---|---|
| `airport` | Airport | live (Oslo lufthavn) |
| `railStation` | Train station | live (Oslo S) |
| `metroStation` | Metro station | live (Holmenkollen) |
| `tramStation` | Tram station | — |
| `busStation` | Bus station | live (Oslo bussterminal) |
| `coachStation` | Coach station | — |
| `ferryPort` | Ferry port | — |
| `harbourPort` | Ferry terminal | live (Moss ferjekai) |
| `ferryStop` | Ferry stop | live (Aker brygge) |
| `liftStation` | Cable car | — |
| `vehicleRailInterchange` | Car train | — |
| `onstreetTram` | Tram stop | live (Aker brygge) |
| `onstreetBus` | Bus stop | live (Oslo S) |
| `other` | (dropped) | live (Fløibanen) |

## Nearby places first (22.12.2026)
When this session already has the phone's own position, the stop search sends it as the geocoder's focus point, so places near the owner rank first: `&lat=59.91&lon=10.75`. Source: the migration guide's table (https://developer.entur.no/docs/open-services/geocoder/migration-v2-v3, last modified 04.12.2026): "`focus.point.lat` | `lat` | focus point latitude", "`focus.point.lon` | `lon`", "`focus.scale` | `radius` | focus radius in km (default 50, decimals accepted)", "`focus.weight` | `weight` | 0-1 (default 0.5)"; "Sending any of them without both `lat` and `lon` is a 400 error"; and the geocoder page's own example, `…/autocomplete?q=haugen&lat=59.9&lon=10.7`. `radius` and `weight` are not sent (Entur's defaults).

- **Seen live 22.12.2026** ("Torget", our full query): without a focus the answer began Bergen, Voss, Nesodden; with `lat=63.43&lon=10.40` it began Hitra, Gjemnes, Molde — the same shape (`scripts/fixtures/entur/geocoder-v3-focus.json`).
- **Which position:** only the phone's own (`source: 'gps'` — what the geolocation read keeps in the cache), read from that cache: a search never asks the phone, never prompts, and never uses the saved Home place or the Oslo fallback, which are not where the owner is. Without it the query is exactly the one in the table above (`useStopSearch`, `searchFocus`).
- **How exact:** cut to two decimals, about a kilometre — a ranking hint needs no more. The position goes to Entur in the request's address and nowhere else: it is in no log (the search's errors name a status only) and no device copy of the app's answers (`stopSearch` in `NEVER_KEPT`); the service worker keeps Entur's GET answers, with that address, for 2 minutes (`transit-api`, emptied at sign-out).
- **Trap:** with a focus a nearby address or place can rank above a stop of the same name further away; a stops-only list still filters the 15 results it gets.

## Fields we deliberately don't use
`names.label`, `source`, `stopPlaceRole`, `transportModes`, `fareZones`, `categories` (OSM tags), the `address.*Id` fields, `metadata` and `bbox`: nothing on screen needs them. `custom-poi` results are skipped (unknown layer).

## Traps
- `countries` takes lowercase alpha-2: `countries=no` works, `countries=NOR` returns **no results and no error** (live, 26.10.2026).
- v3 renamed the parameters: `text` → `q`, `size` → `limit`, `boundary.country` → `countries`; the layer `venue` is now `stopPlace`, and v1's `address` layer is split into `address`, `street`, `poi`, `place` and `groupOfStopPlaces`. A v1 value sent to v3 matches nothing, silently.
- Per Entur's migration page, addresses with a house number appear only when the query has a digit (or `sources` names the address register); stops and named places don't need one.
- v3 ranks by importance a little more than v1 did, so the order of results can differ from before.
- `sources=nsr` was too strict for partial stop names in v1; v3 search uses no `sources` filter.
- **Journey Planner — a field check names `__type` once a request.** Live 22.12.2026: one query asking `__type` for three types answered HTTP 200 with `errors: [{ message: "This request is not asking for introspection in good faith - QueryType.__type is present too often!", extensions: { classification: "BadFaithIntrospection" } }]`; the same question for one type (`{ __type(name: "Mode") { enumValues { name } } }`) answered normally. The live field check `.claude/rules/home.md` asks for goes one type at a time.
- **Journey Planner — a trip may hold a carpooling leg.** Entur's Journey Planner page (last modified 08.12.2026): "Trip results can include carpooling legs from our partner operators. A carpooling trip is offered by a private person." The live `Mode` list on 22.12.2026: `air`, `bicycle`, `bus`, `cableway`, `water`, `funicular`, `lift`, `rail`, `snowAndIce`, `metro`, `taxi`, `tram`, `trolleybus`, `monorail`, `coach`, `foot`, `car`, `scooter`, `carpool`. `transit-lookup.ts`'s `KNOWN_MODES` has no `carpool`, `scooter` or `snowAndIce`, so Ask AI's tool names such a leg "other". No carpooling leg was seen live, and how Home's trip list draws one was not checked.

## Log
### 22.12.2026 — where the bus is, nearby places first, no retry after a 429
- **Vehicle Positions is read** in the transit popup ("Vehicle Positions" above): one question for the runs on screen, every 30 s while the popup shows them. **Ruter sends no vehicle positions to Entur**, so the live line shows only for other operators.
- **A second source for runs without a vehicle** (owner, 22.12.2026: "A and B"): the same service's `timetables` — the last stop a vehicle was recorded leaving, said with its time ("2 stops away at 17:26"), shown only while the run has reported within 60 s, at most 6 runs a refresh (about 20 kB). "The second source" above.
- **The stop search ranks nearby places first** when the phone's own position is known ("Nearby places first" above).
- **No 429 is retried** ("How we authenticate"); the board and the vehicle line wait 2 minutes after one.
- **Two fields added to the departures and trip questions** — `date`, `stopPositionInPattern`, `serviceJourney { id }` (and the leg's `quay { id }`): what the vehicle question is asked with. Checked on the live `EstimatedCall` type (one `__type` question) and one live answer each for a departure and a trip leg (`scripts/fixtures/entur/journey-run-calls.json`).
- **Not verified:** a Ruter vehicle (there is none); a cancelled run's `cancellation: true` and a recorded call without a time (neither seen); how well the 60 s limit holds outside the two rush-hour samples at one stop; a vehicle that is `ASSIGNED`, `OFF_ROUTE` or `CANCELLED`, and an `occupancyStatus` other than the three seen (the schema's values only); a real 429 from any Entur service (the rule is checked against stand-in answers); the limits of the vehicle service (none published, no headers); all of it on the iPhone.

### 22.12.2026 — re-checked against the provider
- **Confirmed, nothing to change in code:** the one Journey Planner endpoint (`POST https://api.entur.io/journey-planner/v3/graphql`) and geocoder v3 (`/v3/autocomplete`); `ET-Client-Name` on every request ("Every Entur API — open and partner — requires your application to identify itself"), now spelled as "`<company>-<application>` (lowercase, no spaces)" — `lasciviens-project-daily` fits. Sources: https://developer.entur.no/docs/getting-started, https://developer.entur.no/docs/open-services/journey-planner (last modified 08.12.2026).
- **Live, one answer each (Jernbanetorget, generic client name):** the geocoder's feature still has every field in "Fields we read and write" (`properties.id` `NSR:StopPlace:58366`, `names.default` / `names.display`, `address.locality`, `layer: "stopPlace"`, `stopPlaceTypes: ["onstreetBus","onstreetTram","metroStation"]`, `geometry.coordinates` `[10.75038, 59.911898]`) and the unused ones (`source`, `stopPlaceRole`, `transportModes`, `fareZones`, `categories`, `address.*Id`); `estimatedCalls` still answers `realtime`, `cancellation`, `aimedDepartureTime`, `expectedDepartureTime`, `destinationDisplay.frontText`, `quay.publicCode`, `serviceJourney.line.publicCode` / `.transportMode` and `.situations { summary { value language } severity }` (a line carried one: "Ruteendring i juleferien", `severity: "normal"`).
- **Geocoder v1/v2:** still only "deprecated as of 12.06.2026", no end date (https://developer.entur.no/docs/open-services/geocoder/migration-v2-v3, last modified 04.12.2026). Entur's terms now promise that after a breaking change the previous version runs "in parallel for a minimum of 12 months" (https://developer.entur.no/terms-of-service, last modified 21.10.2026). We are on v3.
- **Corrected here:** Entur does publish rate-limit numbers ("How we authenticate": 500 trip requests and 1000 other requests a minute for a named client; no retry after a quota 429). Source: https://developer.entur.no/docs/open-services/journey-planner/rate-limiting.
- **The old portal is on its way out:** developer.entur.org now opens with "This is the old developer portal … This old version will be retired once its content has moved, but API changes are still published here for now, under News and Notifications." Its news list (https://developer.entur.org/pages-intro-news) has no 2025–2026 entry about the Journey Planner or the geocoder. The Settings API list already links developer.entur.no; the 23.11.2026 check above names the old portal's pages, which the new portal's Getting started and Journey Planner pages replace.
- **Terms that ask something of us** (https://developer.entur.no/terms-of-service): open data is under NLOD and "requires attribution" — "State that the data originates from Entur", "Link to the applicable licence"; default text: "Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Entur AS." No transit screen showed a credit (Settings' API list names Entur; in the app's screens "EnTur" appeared only in code comments); **added the same day**: the transit popup's last line is "Transit data: Entur · NLOD", the licence as a link to https://data.norge.no/nlod/en/2.0 (`DataCredit`, `ENTUR_CREDIT`; `docs/features/home.md`). Ask AI's tool result already starts "Live data from Entur". A fake or random `ET-Client-Name` is not permitted. Entur logs the IP address, request path and client name for 14 months; the Journey Planner page adds that searches feed anonymised statistics and that an API user informs its own end users.
- **New** (all open, the same header, no key; the first two are in use since the same day — the entry above — the rest unused):
  - Vehicle Positions — `POST https://api.entur.io/realtime/v2/vehicles/graphql` (and a WebSocket for updates): a vehicle's `location`, `bearing`, `speed`, `delay`, `occupancyStatus`, filtered by `codespaceId`, line, mode or a bounding box. https://developer.entur.no/docs/open-services/vehicle-positions
  - Geocoder v3's focus point on `/autocomplete` (`lat`, `lon`, `radius` in km, default 50, `weight` 0–1, default 0.5) to rank places near a position first; still unused: a hard `bbox`, and the `/v3/reverse` and `/v3/place` endpoints. https://developer.entur.no/docs/open-services/geocoder (last modified 16.09.2026) and the migration guide.
  - Mobility — shared bikes and scooters as GBFS 2.3 / 3.0 feeds (`https://api.entur.io/mobility/v2/gbfs/v3/manifest.json`; a system such as `oslobysykkel` has `station_status.json`) and a GraphQL API. https://developer.entur.no/docs/open-services/mobility
  - Transit Data (beta, `v1beta`: "the schema can change before a stable release") — lines, stops, journeys and operators by GraphQL, and an MCP server (`https://api.entur.io/transit-data/v1beta/mcp`). https://developer.entur.no/docs/open-services/transit-data
  - Emissions Calculator — CO2e of a trip per transport mode. https://developer.entur.no/docs/open-services/emissions-calculator
- **Two new traps** (above): one `__type` a request; a trip may hold a `carpool` leg.
- **Not verified:** the limit headers under our own client name (the calls used a generic one); a trip answer and the nearest-stop question (not asked again); how Home's trip list draws a `carpool` leg.

### 24.11.2026 — readable stop kinds
The stop search showed the raw `stopPlaceTypes` ("onstreetBus, railStation") and its list was cut off by the card around the field. The parser now maps the codes to words from the table above; the list is anchored (portalled) so it is never clipped.

### 26.10.2026 — geocoder v1 → v3
v1/v2 deprecated on 12.06.2026 (no end date announced). Moved the browser's stop search (and the old `ai-proxy`'s two searches, removed in AI phase 5) to v3 through one pure block (`enturGeocoder.ts`), checked against live answers for a stop and an address. Saved stops are unaffected (same NSR ids).
