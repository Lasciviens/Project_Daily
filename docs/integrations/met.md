# MET Norway (the weather API behind Yr)

Checked: 22.12.2026 against MET's own pages — the documentation of Locationforecast 2.0, Nowcast 2.0, MetAlerts 2.0 (with its "MetAlerts GeoJSON format" page) and Airqualityforecast 0.1, the Terms of Service (last revised 05.11.2026) and the licence page — and one live answer per product for Oslo's centre (59.914, 10.752), sent under a generic client name and saved in `scripts/fixtures/met/` (the warnings' polygons and municipality lists cut short). Also read that day: the air product's `/aqi_description`, MetAlerts' own `/example.json?lang=en`, and one refusal each from Nowcast (London) and the air forecast (Stockholm), to see how each says "not here".

Four products feed Home's weather: **Locationforecast** (the forecast, since 05.06.2026) and, since 22.12.2026, **Nowcast** (rain in the next two hours, from radar), **MetAlerts** (weather warnings) and **Airqualityforecast** (the air quality index). The owner asked for the check (22.12.2026: "Also do a check for api and integrations if there some sort of updates or New features we can use add them and update the files") and picked the three new ones from the lead's list. What Home shows with them: `docs/features/home.md` → Weather.

## How we authenticate

No key, no account. MET asks every client to identify itself (Terms of Service → Identification): "All requests must (if possible) include an identifying User Agent-string (UA) in the request with the application/domain name, optionally version number." A web page cannot set `User-Agent`; the same section covers that case: "the website must instead identify itself using an Origin (Javascript) or Referer (for image links) header (this is done automatically in modern browsers)". So the app sends **no header of its own**: the browser adds `Origin`.

It also must not add one. Terms of Service → Direct client-to-API connections: "Non-simple javascript requests (i.e. using authentication or other custom headers) and CORS preflights (whitelisting of your domain in the `Access-Control-Allow-Origin` header) is explicitly not supported." A custom header would turn the request into one with a preflight, which MET does not answer. The same section allows the direct calls: "Low-volume websites and mobile apps may use simple cross-origin Javascript requests and direct image links, provided the sites identifies itself as described above." This app has one user. (If it ever had many, MET wants a caching proxy in between — and recommends one for privacy: see Traps → Position.)

### The terms are an agreement a person accepts — the owner's step

Terms of Service → "Use of AI agents" (marked "New" on the page; read 22.12.2026, the page says "The last revision was on 2026-11-05."):

> "The Terms of Service constitute a legally binding agreement which must be read, understood and accepted by a human in authority before using our service. When using AI tools for code generation it is your responsibility to ensure that the code follows the TOS."

This app's MET code was written by AI tools, and since 22.12.2026 it calls three more products. An AI cannot accept an agreement for the owner, so reading https://api.met.no/doc/TermsOfService and accepting it was a row in `docs/deploy-checklist.md`. The same section asks not to send MET AI-written mail about the terms, and says MET does not "confirm" a design — so nothing was asked of MET; this page's reading of the terms is the builder's.

**Accepted by the owner on 23.12.2026: "I accept met".** The checklist row is gone (git keeps it). What the lead had told the owner before that answer, so the record is whole: the terms were read on 23.12.2026; nothing in them asks for payment, registration or indemnity; MET logs the caller's IP address and the position sent; calling from a browser is allowed for low-volume sites, and its conditions are "still under review"; and the app did not yet log a 203 — which the cleanup of the same day fixes (Traps → "A `203` status", below). The builder's note: what was accepted is the revision of 05.11.2026; a later revision is the owner's to read again.

## Endpoints we call

All `GET`, all from the browser, all with `lat` and `lon` rounded to 3 decimals (`weatherCoord`; MET allows at most 4, and "For new products, requests with 5+ decimals will return a 403 Forbidden").

| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=…&lon=…` | `weatherApi.fetchWeather`, only through `weatherReader` (`useWeather`) | Home opens; then when the app comes to the front or on a timer, once the wait is over | The same position at most every 30 minutes inside the Nordic box, every 3 hours elsewhere (below) |
| `https://api.met.no/weatherapi/nowcast/2.0/complete?lat=…&lon=…` | `metExtras.readWeatherExtras` → its `metReader` | After Home has drawn with its own data; then every 5 minutes while a weather screen is mounted and the app is in front | At most every 5 minutes per position, and never before the answer's `Expires` |
| `https://api.met.no/weatherapi/metalerts/2.0/current.json?lat=…&lon=…&lang=en` | the same, its own `metReader` | the same tick | At most every 10 minutes per position, and never before `Expires` |
| `https://api.met.no/weatherapi/airqualityforecast/0.1/?lat=…&lon=…&areaclass=grunnkrets&filter_vars=AQI` | the same, its own `metReader` | the same tick | At most once an hour per position; a position MET does not know (outside Norway) not again for a day |

None of the three new ones is asked outside the app's Nordic box (`inNordicBox`: 54.5°N–71.5°N, 4°E–31.5°E), without a position, before Home has drawn (`whenSettled`), or while no weather screen is mounted (`useWeatherExtras`).

### How often MET may be asked

Terms of Service (revised 05.11.2026), the parts the app is built on:

- "Cache data locally and don't repeat identical requests more often than specified for each product."
- "Some products (e.g. Locationforecast) may have specific instructions on how long to wait until repeating identical requests. If not specified otherwise in the product documentation, use the caching instructions in the response header as specified below." — "Never repeat requests until the time indicated in the Expires response header."
- "Applications on mobile devices must not retrieve new data as long as the application is not in use." — "Avoid continuous updating of mobile devices, e.g. whenever the GPS location changes by a few metres."
- "If you need push notification (e.g. for MetAlerts), don't make more than one poll every 10 mins."
- "Keep total traffic below 20 requests per second."

Locationforecast's own page gives the forecast's rule: "Identical requests should not be repeated more often than every 30 mins for the Nordic region, or every 3rd hour for the rest of the world." The three other pages give no time of their own, so their rule is `Expires`. Seen on the live answers of 22.12.2026 (`Expires` minus `Last-Modified`): the forecast 31 minutes, the nowcast 3 minutes, the warnings 85 seconds, the air forecast 6 minutes.

The app waits longer than that on purpose (`MET_WAIT_MS` in `metExtras.ts`; the wait is the longer of this and the answer's `Expires`, which is believed for 6 hours at most):

| Product | The app's wait | Why |
|---|---|---|
| Nowcast | 5 minutes | "Forecasts are updated every 5 minutes" (its page): asking sooner returns the same forecast |
| MetAlerts | 10 minutes | MET's own number for polling warnings; its JSON is "rather slow and costly to produce" |
| Airqualityforecast | 1 hour | hourly points from one model run a day ("Air quality forecast data are updated daily") |

A product that answers nothing usable (a failure, another shape) waits the same time before it is asked again, so a broken endpoint is not asked on every tick. MET's refusals wait longer: "not covered" (400, 404, 422) a day, "refused or throttled" (403, 429) an hour — "Always check response Status headers and limit traffic immediately if this should happen."

What the app itself keeps: the answers live in the tab's memory only, by position (at most 20 positions a product), and sign-out empties them with the forecast's (`onForgetWeather`); nothing goes to the device copy of the app's answers, and the service worker never keeps the three (`vite.config.ts`: a `NetworkOnly` rule before the forecast's `NetworkFirst` one). One small note does stay on the device, and has nothing of an answer or a position in it: when this device last logged a product's 203 (`lasci.met.retiring`: product names and times; Traps → "A `203` status").

What the browser keeps, outside the app's reach: its own HTTP cache holds each MET answer under its address — which carries the position, to 3 decimals — until the answer's `Expires` (minutes for the three new products, half an hour for the forecast), and a reload inside that time is answered from it. Sign-out cannot clear that cache (a page has no way to), so for those minutes the last position asked for stays on the device. The forecast's call has had the same exposure since it was built. The lead's decision (22.12.2026): say so, and do not send `cache: 'no-store'` — a reload inside `Expires` would then ask MET again, against "Never repeat requests until the time indicated in the Expires response header".

## Fields we read and write

Nothing is ever written to MET. Every field below is checked where it is read (`parseNowcast`, `parseAlerts`, `parseAirQuality`): another type or shape is "nothing", never a throw (`scripts/verify-weather-extras.cjs`).

### Locationforecast 2.0 — `compact` (`scripts/fixtures/met/locationforecast-oslo.json`)

A GeoJSON `Feature`; 87 points on 22.12.2026: hourly for a little over two days, then every 6 hours, to ten days ahead.

| Field | Shape seen | Where it goes |
|---|---|---|
| `properties.timeseries[].time` | `"2026-12-22T16:00:00Z"` | the hour of a point (shown in local time, `HH:00`) |
| `…data.instant.details.air_temperature` | `5.1` (°C) | now, the hours, a day's low and high |
| `…instant.details.wind_speed` · `wind_from_direction` | `2.3` (m/s) · `158.0` (degrees, where it comes from) | wind and its compass point |
| `…instant.details.relative_humidity` · `air_pressure_at_sea_level` · `cloud_area_fraction` | `94.1` (%) · `1012.4` (hPa) · `100.0` (%) | humidity, pressure, cloud cover |
| `…data.next_1_hours.summary.symbol_code` (else `next_6_hours`) | `"lightrain"`, `"cloudy"`, `"clearsky_day"` | the weather symbol and its name |
| `…data.next_1_hours.details.precipitation_amount` (else `next_6_hours`) | `0.3` (mm) | rain per hour and per day |

### Nowcast 2.0 — `complete` (`nowcast-oslo.json`)

A GeoJSON `Feature`; 23 points five minutes apart (16:20 to 18:10 UTC on an answer fetched at 16:20:01).

| Field | Shape seen | Where it goes |
|---|---|---|
| `properties.meta.radar_coverage` | `"ok"` (the page lists `ok`, `temporarily unavailable`, `no coverage`) | anything but `ok` → no rain line |
| `properties.meta.updated_at` | `"2026-12-22T16:17:53Z"` | a nowcast made more than 20 minutes ago says nothing |
| `properties.timeseries[].time` | `"2026-12-22T16:25:00Z"` | a radar point's time (the line's `HH:MM`) |
| `…data.instant.details.precipitation_rate` | `0.0` (mm an hour) — on every point | wet from 0.1 mm an hour (`WET_MM_H`, the app's own line) |
| `timeseries[0].data.next_1_hours.summary.symbol_code` | `"cloudy"` — on the first point only | "Snow" or "Sleet" instead of "Rain" when the symbol names it |
| `timeseries[0].data.instant.details.air_temperature` | `5.1` — on the first point only | with a symbol that names nothing falling: 0° or colder → "Snow" |

### MetAlerts 2.0 — `current.json` (`metalerts-current-oslo.json`, `metalerts-example-en.json`)

A GeoJSON `FeatureCollection`. Oslo had no warning on 22.12.2026: `{"features":[],"lang":"no","lastChange":"2026-12-22T16:20:02+00:00","type":"FeatureCollection"}`. The fields below were seen on MET's own example warnings (`/example.json?lang=en`, five test warnings that "don't expire until 2034") and are described on MET's GeoJSON format page.

| Field | Shape seen | Where it goes |
|---|---|---|
| `features[].properties.status` | `"Test"` on the examples; `"Actual"` on a real one (GeoJSON page) | only `Actual` is shown |
| `…properties.riskMatrixColor` | `"Yellow"`, `"Orange"` (the page: "Green", "Yellow", "Orange" or "Red") | the level: its tone and word; green or unknown → no warning |
| `…properties.awareness_level` | `"2; yellow; Moderate"`, `"3; orange; Severe"` | the level when `riskMatrixColor` is missing (its second part) |
| `…properties.eventAwarenessName` | `"Blowing snow"`, `"Very heavy rainshowers ongoing"` | the warning's short name (80 characters at most) |
| `…properties.title` | `"Blowing snow, yellow level, Rogaland, 2024-03-19T11:05:00+00:00, 2024-03-19T14:05:00+00:00"` | only its first part, when there is no `eventAwarenessName` |
| `features[].when.interval` | `["2024-03-19T11:05:00+00:00", "2034-03-19T14:05:00+00:00"]` | when it holds: the banner's time, the popup's span |
| `…properties.area` | `"Rogaland"`, `"Inner parts of Troendelag"` | beside the span in the popup (80 characters) |
| `…properties.description` · `instruction` · `consequences` | sentences in the asked language | the popup: MET's text, "What to do:", "What it can do:" (600 characters each) |
| `…properties.id` | `"2.49.0.1.578.0.20240319110603.082"` | a list key only, when it looks like an id |

Every text is drawn as text (never HTML) and no link is made from an answer.

### Airqualityforecast 0.1 (`airquality-oslo-aqi.json`, one unfiltered hour in `airquality-oslo-one-hour.json`)

`{ meta, data: { time: [...] } }`; 56 entries on 22.12.2026: 55 hourly points whose `from` equals `to`, then one whole-day summary (`from` 23:00, `to` 22:00 the next day, no `reason`).

| Field | Shape seen | Where it goes |
|---|---|---|
| `data.time[].from` · `to` | `"2026-12-22T16:00:00Z"` (both) | the hour of a point; an entry longer than an hour is left out |
| `…variables.AQI.value` | `1.3630696535110474` (`units: "1"`) | the index: MET's class and words |
| `…reason.variables` | `[]` on every hour that day; MET's page shows `["pm10_concentration", "o3_concentration"]` | the main pollutant: the first one named, if it is one of MET's five |

The classes and words are MET's own, from `/aqi_description` (the `AQI` entry, read 22.12.2026), copied into `airQuality.ts`:

| Class | Index | `text` | `short_description_EN` | The app's tone |
|---|---|---|---|---|
| 1 | under 2.0 | low | little health risk | success |
| 2 | from 2.0 | medium | moderate health risk | warn |
| 3 | from 3.0 | high | high health risk | danger |
| 4 | from 4.0 | very high | serious health risk | danger |

The pollutants an answer may name are MET's `filter_vars` list: `pm10_concentration` (PM10), `pm25_concentration` (PM2.5), `no2_concentration` (NO₂), `o3_concentration` (O₃), `so2_concentration` (SO₂). Any other name is not shown.

## Fields we deliberately don't use

- **Locationforecast:** `next_12_hours` (a coarser symbol), `properties.meta` (units, `updated_at`: the app shows when it read the forecast), `geometry` (the point and its altitude); the `complete` product's extra variables (gusts, UV, fog, probabilities) are not asked for.
- **Nowcast:** the first point's other details — `apparent_air_temperature` (new on 07.09.2026: a "feels like" from MET; the app still works its own out from the forecast, so the tile and the brief agree with each other), `relative_humidity`, `ultraviolet_index_clear_sky`, `wind_*`, `wind_speed_of_gust` — and `next_1_hours.details.precipitation_amount`: the forecast already shows these, and two sources for one number would disagree on screen. `/classic.xml`, `/coverage` (a shapefile) and `/status` are not called.
- **MetAlerts:** `geometry` (the polygon: MET already picked the warnings for the position), `web`, `contact` and `resources[].uri` (links out — never followed, never shown: an answer makes no link), `severity`, `certainty`, `awarenessSeriousness`, `awarenessResponse` (the level and MET's own texts say it), `event`, `awareness_type`, `geographicDomain`, `county`, `municipality`, `incidentName`, `triggerLevel`, `eventEndingTime`, `altitude_above_sea_level`, `ceiling_above_sea_level`, `type` (Alert or Update: both are warnings in force), and the collection's `lang` and `lastChange`. The RSS and CAP XML outputs, `/all`, `/archive`, `/test` and `/locations` are not called.
- **Airqualityforecast:** `meta` — it names the basic statistical area the position is in (`location.name`, `path`, `areacode`), which is where the phone is: never read, never shown. The per-pollutant values (`AQI_no2`, `AQI_pm10`, `AQI_pm25`, `AQI_o3`, the four `*_concentration`, 28 `*_fraction_*` shares) are not even asked for: `filter_vars=AQI` cuts the answer from 125 kB to 9 kB. `/stations`, `/reftimes`, `/areas` and `/met` are not called; `/aqi_description` was read once, by hand.

## Traps

- **Position.** MET keeps what it is sent (Terms of Service → Personal data: "the user's IP address will be stored in our logs, along with any possible geocoordinates used in requests"). So the position is rounded to 3 decimals (about 100 m), goes only to MET in the query MET requires, is never logged by the app, is never stored by the app on the device (the browser's own HTTP cache keeps each answer's address until its `Expires`: "How often MET may be asked", above), and the three new products are not asked at all outside the Nordic box.
- **Nowcast outside the Nordic area cannot be read from a browser.** It answers `422 Unprocessable Entity` as `text/plain` ("Nowcast is only available for the Nordic area", header `X-ErrorClass: Outsidegeographicarea`) **without** `Access-Control-Allow-Origin`, so a page sees a network error, not a status. That is why the app decides by its own box before asking. The air forecast's refusal does carry the CORS headers.
- **The documentation calls the field `RadarCoverage`;** the answer's field is `properties.meta.radar_coverage`. Version 0.9 answered 422 outside radar range; 2.0 answers 200 with temperatures and the flag.
- **Only the first Nowcast point has the weather;** the other 22 have `precipitation_rate` alone.
- **A radar forecast ages fast.** A copy from any cache would name rain that has passed, so the rules refuse a nowcast older than 20 minutes (`updated_at`), a screen drops a line whose time has passed, and the service worker keeps no copy.
- **MetAlerts' JSON is "beta".** Its page: "currently considered a beta feature, and not suitable for high volume production as it is rather slow and costly to produce", and the format page is headed "This is a draft, expect sudden changes and come back later" — with "We do not plan to make any more changes to the GeoJSON format in version 2.0". One person's phone every 10 minutes is not high volume; a changed shape shows no banner rather than a broken one. The supported output is RSS plus one CAP XML file per warning ("Do not download each CAP file more than once"): more requests and an XML parser, for the same fields.
- **MetAlerts answers in Norwegian unless asked:** `lang=en`. The level words and the area still come from MET (`"Inner parts of Troendelag"`).
- **`title` holds ISO dates** — never shown whole; the app formats `when.interval` itself (DD.MM.YYYY HH:MM).
- **Test warnings** have `status: "Test"` (MET's `/example` and `/test` outputs; the GeoJSON page: "Actual" or "Test", "indicating if the alert is real or just dummy data"): only `Actual` is shown.
- **MetAlerts is Norway's** ("meteorological warnings for land, coastal and sea regions"); what it answers for a position outside Norway was not tried — anything but a list of warnings is read as none. Flood warnings are NVE's ("For flood warnings, see api.nve.no"), not asked.
- **The air forecast covers Norway only** and answers a position elsewhere with `400 {"detail":"unknown location: (18.069,59.329)"}` (longitude first). Its page: "The availability and content of this product may change without further notice" — it is version 0.1.
- **The air forecast's hours are instants** (`from` equals `to`), not the hour spans of MET's 2018 example; the last entry is a day's summary with another shape.
- **`reason.variables` was empty on every hour seen** (the air was good); a named pollutant is known from MET's documented example only. Not seen live.
- **A `203` status means the product version is deprecated** (Terms of Service: "this should be logged and/or shown as a warning"). The answer is still good and is used as ever. Since 23.12.2026 the app does both things the terms name, for the forecast and the three smaller products (`api/metNotice.ts`, pure; `scripts/verify-weather-extras.cjs` §8):
  - **Logged:** one line a product in the app's own error log (`app_error_logs`, Developer → Errors; kept two days) — "MET is retiring nowcast/2.0: its answer came with status 203 (deprecated)", with `action: met_retiring` and the product. Once a product a page, and at most once a day on a device (a small device note, `lasci.met.retiring`, holds when), never one a read. The line names one of four constant product names (`locationforecast/2.0`, `nowcast/2.0`, `metalerts/2.0`, `airqualityforecast/0.1`) and nothing else: never an address, so never the position.
  - **Shown:** one quiet line above the credit of the weather details — the popup and the widget, one component: "MET is retiring this data version".
  - What to do then: read the product's changelog on api.met.no, move the address to the new version, re-check the fields above against one live answer. Deprecations are also announced on MET's api-users list. Not seen live: no product answered 203 when this was built.
- **`Expires` and `Last-Modified` are readable from a page** (CORS-safelisted headers); `If-Modified-Since` is the browser cache's job, the app adds no header.

## Log

### 24.12.2026 — the forecast has a limit
The main forecast (`fetchWeather`) ends at 15 s and says "The weather service took too long to answer"; an answer without
`properties.timeseries` is a failure in plain words. The three smaller products had their own limit already. `limits.md`.

### 23.12.2026 — the owner accepted the terms; a 203 is logged and shown
The owner (23.12.2026): "I accept met" — recorded under "The terms are an agreement a person accepts", and the deploy-checklist row is deleted. In the cleanup the owner asked for the same day ("Do the cleanups as well"), MET's 203 — until then read as a normal answer in silence — is logged once a product and shown in the weather details (Traps). No new request to MET, no new field read.

### 22.12.2026 — Nowcast, MetAlerts and Airqualityforecast added; this page written
The owner's integrations check ("Also do a check for api and integrations if there some sort of updates or New features we can use add them and update the files") and the three additions the owner picked for Home: the rain line, the weather warning banner and the air quality line (`docs/features/home.md` → Weather). Each field above was confirmed on a live answer or MET's own example before code read it; the fixtures are in `scripts/fixtures/met/`. New since the forecast was first built, and noted here: the Terms of Service revision of 05.11.2026 (waiting times, `Expires`, mobile apps, and "Use of AI agents": the terms are an agreement "which must be read, understood and accepted by a human in authority" — a deploy-checklist row for the owner), Nowcast's `apparent_air_temperature` (07.09.2026, not used). Not seen live: a real warning (`status: "Actual"`), a named pollutant, rain on the radar, a 203.
