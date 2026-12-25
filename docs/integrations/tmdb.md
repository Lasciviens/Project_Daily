# TMDB (The Movie Database)

Checked: 22.12.2026 against TMDB's own documentation (https://developer.themoviedb.org/docs/authentication-application, the
same text as on 23.11.2026, when https://developer.themoviedb.org/reference/intro/authentication was read with it: an
application can send the **API Read Access Token** as
`Authorization: Bearer <token>` on every v3 endpoint, or the v3 **API Key** as the `api_key` query parameter); the rate-limit
guide, the reference pages this file names, the FAQ and the API terms of use were read the same day — the Log's 22.12.2026
entry says what was confirmed and what was found. **No live call was made
from a development session** (no token there): the Bearer header is as TMDB documents it, and the browser path was exercised against the
harness's made-up TMDB answers only — the first real deploy is the live check (`docs/deploy-checklist.md`, "TMDB read token").

Media's feature description: `docs/features/media.md`; the Trakt sync that also calls TMDB: `docs/integrations/trakt.md`.

## How we authenticate

- **Since 23.11.2026: the v4 "API Read Access Token" as `Authorization: Bearer`**, never in a URL (AGENTS.md → Security: a key never
  travels in a URL when the API takes a header). Before, the v3 key went in `?api_key=` from both places below, so it was in every request
  URL (browser history, a proxy's log, an error message).
- **Browser** (`src/integrations/tmdb/client.ts`, `tmdbFetch`): `VITE_TMDB_READ_TOKEN`, a GitHub Actions secret baked into the website at
  build time. A browser has no place to hide it, so it is in the public bundle: it is a read-only token, which is why it is "client-safe", and
  the header only stops it from leaking through URLs. The real fix for the bundle would be a TMDB proxy behind the owner's login (an edge
  function that holds the token) — a bigger change with its own plan, not done here.
- **Functions** (`trakt-api`: `tmdb()` and `tmdbQ()`; `media-watch`: `tmdbGet()`): `TMDB_READ_TOKEN`, an Edge Function secret.
- **The two places hold ONE token** (TMDB gives an application a single read token). Rotating it means updating both
  `VITE_TMDB_READ_TOKEN` (then a deploy) and `TMDB_READ_TOKEN`. TMDB ties the read token to the v3 API key: **do not make a new v3 key**,
  it would cancel the token. The token is a JWT whose payload carries the TMDB account's object id (`sub`), and the public website bundle
  carries it — one more reason to treat it as read-only and public, never as a secret.
- **Fail closed:** a missing value, or one that is not shaped like the token (three dot-separated parts — the 32-character v3 key is not),
  stops the call before anything is sent, with a plain message naming the secret (`TMDB_READ_TOKEN is not set …` /
  `VITE_TMDB_READ_TOKEN is not set …`). The Trakt card shows a warning line when the function reports `tmdbToken: false` (`status`), and
  `deploy.yml` refuses to build the website while `VITE_TMDB_READ_TOKEN` is empty (the live site stays as it is). There is no fallback to the old key in the URL. `verify-secret-errors` checks the header, the empty
  URL and the refusals.
- Where to get it and where to set it: `docs/deploy-checklist.md`, "TMDB read token".

## Endpoints we call

| Endpoint | Called by | When |
|---|---|---|
| `GET /3/search/movie`, `/3/search/tv` | Media search, and the Trakt match picker (`TraktMatchSheet`) | typing a title (200 ms after the last key; the picker: title + year, 400 ms); once more with the year as a parameter when a typed year is in none of the titles found (below) |
| `GET /3/movie/{id}`, `/3/tv/{id}` (+ `append_to_response`), `/3/tv/{id}/season/{n}`, `/3/collection/{id}`, `/3/trending/…`, `/3/discover/…`, `/3/watch/providers/…` | the Media pages (`tmdbApi.ts`) | opening a title, discovery lists |
| `GET /3/search/person?query=` | the overview's search (`searchPeople`, 24.12.2026) | with the titles' search, only for words that can be a name (letters, four or more) |
| `GET /3/person/{id}?append_to_response=combined_credits` | a person's page (`getPerson`, 24.12.2026); one request for the person and all their films and shows | opening it |
| the same `GET /3/movie/{id}` / `/3/tv/{id}` read (a film's now with `release_dates` too) | the notification center's film and TV panel and the title popup's cinema and where to watch (21.12.2026, below) | opening a film or TV notice's row, or a title |
| `GET /3/movie/{id}`, `/3/tv/{id}` | `trakt-api` (`tmdb()`) | adding a title that came from Trakt; telling Completed from Watching |
| discover / collection / person / company / keyword reads | `trakt-api` Follows (`tmdbQ()`) | the daily follow check, Check now |
| `GET /3/tv/changes`, `/3/tv/{id}?append_to_response=videos,watch/providers`, `/3/movie/{id}?append_to_response=release_dates,videos,watch/providers` | `media-watch` (media alerts, 218; since 242 a film's `release_dates` also gives its Norwegian digital date — the same call, "Digital release notices" below) | once a day (pg_cron) |
| `https://image.tmdb.org/t/p/{size}{path}` | Media screens | pictures (no key) |

## Fields we read

The ones the Media code types in `src/features/media/types.ts`. The Trakt match picker reads only `id`, `title` / `name`,
`release_date` / `first_air_date`, `poster_path` and `overview` of a search result, shows them as text, and keeps only the `id` (a positive
integer) when a pick is saved.

### People (24.12.2026)

Read on 24.12.2026 in TMDB's own reference (`developer.themoviedb.org/openapi/tmdb-api.json`: the schemas and their example,
person 31); `people.ts` was run on that example. No live call.

| Field | Shape in the reference | Used for |
|---|---|---|
| search `results[].id`, `name`, `profile_path` | integer · string · `"/xndW….jpg"` or null | the row: opening the page, the name, the picture or initials |
| search `results[].known_for_department` | `"Acting"`, `"Directing"`, … | Actor / Director under the name |
| search `results[].known_for[].vote_count` | integer, on up to three titles | how widely somebody is known: no row of strangers |
| person `id`, `name`, `profile_path`, `known_for_department` | as above | the page's header and what it opens on |
| `combined_credits.cast[]` / `.crew[]`: `media_type` | `"movie"` or `"tv"` | which list; anything else is left out |
| … `id`; `title` + `release_date` (film), `name` + `first_air_date` (show) | a date is `"1994-06-23"`, or `""` when there is none | the cover, its year, what is out |
| … `poster_path`, `original_language`, `vote_count`, `genre_ids`, `adult`, `video` | as in every list of titles | the cover; Known's order; what is not a feature, and talk shows (10767) and news (10763) |
| cast `character`, `episode_count` | `"Forrest Gump"`, `""` on a talk show · integer, shows only | what is not a role; a guest part |
| crew `job`, `department` | `"Director"` in `"Directing"`, `"Creator"` in `"Creator"`, `"Screenplay"` in `"Writing"` | Directing and Writing |
| title page: `credits.cast[].id`, `credits.crew[].id`, tv `created_by[].id` | integers | opening the person from a title |

Deliberately unused: `popularity` (a week's traffic, not how known somebody is), `biography`, `birthday`, `deathday`, `gender`,
`place_of_birth`, `also_known_as`, `imdb_id`, `homepage`; a credit's `overview`, `backdrop_path`, `order`, `credit_id`.
An `id` joins an address only as a positive whole number (`getPerson`); names are drawn as text.

## Watch providers: JustWatch attribution required

Checked 22.12.2026 (first 03.12.2026) on TMDB's own reference pages for `/movie/{id}/watch/providers` and
`/tv/{id}/watch/providers` (section "JustWatch Attribution Required", the same words on both):
"In order to use this data you must attribute the source of the data as **JustWatch**. If we find any usage not complying with these
terms we will revoke access to the API." No link is asked for. Every place that shows watch-provider data (the `watch/providers` append,
`/watch/providers/{type}`, discover's `with_watch_providers`, the `streaming_arrival` notice, the notification center's
film and TV panel) shows `JUSTWATCH_CREDIT`
("Streaming data: JustWatch", `src/integrations/tmdb/client.ts`); `verify-media-bookmarks` checks the places.

## Traps

- **A year in a search** (read 24.12.2026 in TMDB's own reference, `developer.themoviedb.org/openapi/tmdb-api.json`): `/search/movie` takes `primary_release_year` (and `year`, `region`), `/search/tv` takes `first_air_date_year` ("Search only the first air date. Valid values are: 1000..9999") and `year` ("Search the first air date and all episode air dates"). We send `primary_release_year` / `first_air_date_year`, and only for a year at the end of the words that no title found has in its name (`searchYear.ts`, `useSearchTitles`). Not checked on a live answer: what TMDB finds for "dune 2021" as plain words.
- TMDB's search is by title and returns many titles of the same name: the picker lists the year Trakt gave first and shows the overview.
- A TMDB id of the wrong kind (a show's id for a movie) is a different title, not an error: a saved pick shows the title TMDB reports for it.
- A 401 means the token itself is refused: the run stops with that message instead of trying every title.
- **TMDB's own credit and terms (read 22.12.2026; nothing in the app or this file covered them before; the logo and
  the notice were added the same day, the other points are not acted on).** The JustWatch credit above is not the only
  one. TMDB's API terms of use
  (https://www.themoviedb.org/api-terms-of-use, "last updated on: October 20, 2023") and its FAQ
  (https://developer.themoviedb.org/docs/faq) ask for:
  - **TMDB's logo and a notice:** "You must use the TMDB logo to identify Your use of TMDB, the TMDB APIs, or TMDB
    Content", less prominent than the app's own name, plus the notice "This [website, program, service, application,
    product] uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB." The FAQ adds
    that it "must be within your application's 'About' or 'Credits' type section" and that only TMDB's approved logos
    are used. Until 22.12.2026 the app showed neither: Settings' API list only said "Attribution to TMDB is required
    by its terms." (`apiRegistry.ts`). **Since that day** TMDB's card on Settings → APIs (the app's credits list) shows,
    on the card itself and not behind Details, TMDB's logo and the sentence "This application uses TMDB and the TMDB
    APIs but is not endorsed, certified, or otherwise approved by TMDB." — the terms' own words with "application", one
    of the five words its brackets offer (`ApiEntry.notice` / `noticeLogo`, drawn by `ApiCard`). The logo is TMDB's
    "Primary short (blue)" file from https://www.themoviedb.org/about/logos-attribution ("some logos you can use within
    your application"), kept unchanged as `src/assets/marks/tmdb.svg` (its SHA-256 is the one in TMDB's own file name,
    `blue_short-8e7b30f7….svg`; `verify-api-registry` compares it; imported with `?no-inline`, so it is its own 2 kB
    file and not part of the Settings page's first download — offline it shows as the word "TMDB"), drawn 10 px tall: smaller than the text beside it
    and than the app's own name, never recoloured or reshaped ("Our logo should not be modified in color, aspect
    ratio, flipped or rotated", the FAQ). Media's own screens show no TMDB logo: the terms ask for the notice in an
    About or Credits place, and that is this list.
  - **No copy older than 6 months:** "Cache, for longer than 6 months, any information obtained through or from TMDB
    or the TMDB APIs" is on the list of what one must not do. The catalogue rows (`movies`, `tv_series`: title, poster
    path, dates) are kept as long as the title is in the library; whether every row is read again within 6 months was
    not checked.
  - **No AI use:** also on that list — "Use the TMDB APIs or TMDB Content in connection with, including for training,
    a machine learning (ML) or artificial intelligence (AI) based Application." The `claude` function reads film and
    show titles and release dates that came from TMDB (`movies.title` and `release_date` for the bookmarked-films
    report; the watched titles of a day for the diary's timeline). Whether that counts is the owner's call; it is
    written here so the decision is made knowingly. When the clause was added is not known (the page gives only the
    2023 date).
  - **Non-commercial only**, which this app is (a private, single-owner page with no revenue).

## Media alerts (`media-watch`, migration 218)

Checked: 03.12.2026 against TMDB's own API reference examples — TV series details (https://developer.themoviedb.org/reference/tv-series-details,
example: Game of Thrones, 1399), movie release dates, videos and watch providers (…/reference/movie-release-dates, …/movie-videos,
…/movie-watch-providers, example: Fight Club, 550), the TV change list (…/reference/changes-tv-list), and the guides on change tracking
(…/docs/tracking-content-changes), rate limits (…/docs/rate-limiting) and `append_to_response` (…/docs/append-to-response, and the movie
details reference: "20 items max"). **No live call was made from a development session** (no token there): `scripts/verify-media-watch.cjs`
runs the function's parsing on those documented shapes; the first real run after the merge is the live check.

The owner's request (03.12.2026): new seasons, trailers, the Norwegian cinema date ("Alert when the Norwegian cinema date is announced or
moves"), and streaming arrivals in Norway, for every title in the library. Feature description: `docs/features/media.md`.

### Endpoints

| Call | Why |
|---|---|
| `GET /3/tv/changes?start_date=&end_date=&page=` | The shows whose TMDB data changed: from the day before the newest show snapshot to today, at most 13 days back (TMDB: "up to 14 days at a time"; the list's default is the past 24 hours). Read page by page only while that costs fewer calls than reading the library's shows themselves. |
| `GET /3/tv/{id}?append_to_response=videos,watch/providers&language=en-US` | One show: status, seasons, the next episode, videos, and where it streams in Norway (the owner's "Yes" to streaming arrivals covers TV series and movies). |
| `GET /3/movie/{id}?append_to_response=release_dates,videos,watch/providers&language=en-US` | One film: every country's release dates, videos, and where it streams. One call instead of three. |

Every call goes to `https://api.themoviedb.org/3` only: the path is built from integers the function checked (`/tv/{id}`, `/movie/{id}`,
`/tv/changes`), the URL it built is compared exactly before the call, redirects are not followed (a 3xx is an error), and the token is
`Authorization: Bearer` only. No URL is ever taken from TMDB's answer or from the database.

### Fields read (and their documented shape)

| Field | Shape in TMDB's reference | What we keep |
|---|---|---|
| tv `status` | string; the example is `"Ended"` | one of `Returning Series`, `Planned`, `In Production`, `Ended`, `Canceled`, `Pilot`, else null |
| tv `seasons[].season_number` | array of `{air_date, episode_count, id, name, overview, poster_path, season_number, vote_average}`; the example starts with `"Specials"` = season 0 | `season_count` = the highest season number above 0 (an announced season is listed before it airs); `number_of_seasons` only when `seasons` is missing |
| tv `next_episode_to_air` | an object in the schema, `null` in the example (the show has ended); its fields are the episode shape shown for `last_episode_to_air`: `{id, name, overview, vote_average, vote_count, air_date: "2019-05-19", episode_number, production_code, runtime, season_number, show_id, still_path}` | `next_season`, `next_episode` (both whole numbers, or both null), `next_air_date` (a real day, or null) |
| `videos.results[]` | `{iso_639_1, iso_3166_1, name, key: "O-b2VfmmbyA", site: "YouTube", size, type: "Trailer", official: false, published_at: "2016-03-05T02:03:14.000Z", id}` | `trailer_keys`: `key` of the videos with `site` = `YouTube`, `type` = `Trailer` or `Teaser`, `official` = true, and a key matching `^[A-Za-z0-9_-]{6,20}$`; newest `published_at` first, at most 30, each once |
| movie `release_dates.results[]` | `{iso_3166_1, release_dates: [{certification, descriptors, iso_639_1, note, release_date: "2012-08-28T00:00:00.000Z", type}]}`; types 1 Premiere, 2 Theatrical (limited), 3 Theatrical, 4 Digital, 5 Physical, 6 TV | `no_cinema_date`: the earliest type 3 day in the `NO` entry (the day part of `release_date`) |
| movie and tv `watch/providers.results.NO.flatrate[]` | `results` keyed by country, each `{link, flatrate, rent, buy, ads}`; a provider is `{logo_path, provider_id, provider_name, display_priority}` | `providers`: `provider_name` of Norway's `flatrate` (subscription streaming), by `display_priority`, as plain text (Latin-1 letters, so æ, ø and å stay, digits, spaces and `+ & . ' : ! ( ) -` inside; starting with a letter or digit and ending with one or `+ ! )`, 218's pattern), at most 40 characters, at most 20 names |
| tv/changes `results[].id` | `{"results":[{"id":225591,"adult":false},…],"page":1,"total_pages":18,"total_results":1763}` | the ids (positive integers), `total_pages` |

A part TMDB did not answer (no `videos`, no `release_dates`, no `watch/providers`) is sent as null, which the database never counts as a
change; a part answered with nothing (no Norwegian streaming) is an empty list.

### Fields deliberately unused

- The title, poster, overview and every name in the answers: the notices use the library's own title and poster (`media_watch_targets`), so
  nothing TMDB wrote reaches the lock screen.
- `last_episode_to_air`, `in_production`, `number_of_episodes`, episode names and pictures: the alerts are about what comes next.
- `rent`, `buy`, `ads` and `free` providers, `link` (TMDB's watch page), `logo_path`, `provider_id`: the owner asked for streaming arrivals;
  a provider's name is what the notice says, and no link from an answer is ever kept.
- Release types 1, 2, 5, 6, `certification`, `note`, other countries: the owner asked for the Norwegian cinema date.
  (Type 4, Digital, was on this list until 22.12.2026: "Digital release notices" below.)
- Video `name`, `size`, `iso_639_1`, `iso_3166_1`, `id`, and every site but YouTube: a trailer is opened by its YouTube key only.
- `adult` in the change list.

### Traps

- **Attribution:** TMDB's watch provider data comes from JustWatch, and TMDB says it must be credited to JustWatch. A screen that shows a
  streaming notice or provider list says so.
- **The change list doesn't flag a new streaming service, and it is not a promise:** every show is also read once a week (a show whose
  `media_title_state.checked_at` is more than 7 days old is read, the longest-unread first, within the call budget). So a new service on
  a show, or a change missed because a run was cut short (deadline, call budget, 429), is late by about a week at most, never lost.
  Shows are read before films for that reason.
- **Dates are days:** `release_date` is a date-time at midnight UTC (`2012-08-28T00:00:00.000Z`); only its day part is used, never shifted by a time zone.
- **A re-release** is another type 3 date in the same country (the example's `note` names one): the earliest is the cinema date.
- **The example video is `official: false`:** a fan-uploaded trailer carries `false`; only `true` counts.
- **Rate limits:** TMDB says "somewhere in the 40 requests per second range" and asks to respect a 429; it does not document `Retry-After`,
  so the function uses it when present (seconds or a date; 2 s when absent; at most 30 s, twice, then the run stops). The run makes at most
  1,200 calls, 4 at a time, and stops starting calls after 100 s (edge functions end at 150 s).
- **`append_to_response`** takes at most 20 parts; `watch/providers` keeps its slash (sent as `watch%2Fproviders`, as the website does).
- **218 refuses a whole batch over one bad value** (22023): the function's checks are a subset of 218's (`verify-media-watch` reads 218's patterns, show statuses, ranges, sizes and item keys from the migration itself and runs 5,000 random names and keys through them), and if a batch is still refused its titles go one by one, so one odd title never holds back the rest.
- **`language=en-US` filters the appended videos to English ones:** a trailer published only in Norwegian is never seen. On purpose —
  saved data is English (AGENTS.md), and a trailer key is stored.
- **A `/tv/changes` page count that can't be read** (missing, or above TMDB's 500 pages) means every quiet show is read instead.
- **A title TMDB no longer has (404)** goes to `media_watch_apply` as `{media_type, tmdb_id, gone: true}` and nothing else: 218 sets
  `media_title_state.gone_at`, and `media_watch_targets` leaves the title out for 30 days, so a removed id costs one call a month.
- A 401 stops the whole run (the token is refused for every title) and, like a missing or misshaped `TMDB_READ_TOKEN`, tells the owner:
  `notify_service_problem(user, 'tmdb')` (212's sign-in notice; a service code only, best effort — a failed notice never changes the
  answer). A batch `media_watch_apply` refuses is logged by its error code only, with no notice.

## Digital release notices (`media-watch`, migration 242)

Checked: 22.12.2026 against TMDB's own reference page for a film's release dates
(https://developer.themoviedb.org/reference/movie-release-dates — its markdown copy, stamped `updatedAt` 01.10.2025: the
release-type table, the schema and the documented example answer, Fight Club, 550: 50 countries, 68 entries) and the
`append_to_response` guide (https://developer.themoviedb.org/docs/append-to-response). **No live call was made** (no
TMDB token in a development session): `scripts/verify-media-watch.cjs` and `scripts/verify-notice-media-panel.cjs` run
the parsing on the documented example's shapes; the first real run after the merge is the live check.

The owner, 22.12.2026: "Also do a check for api and integrations if there some sort of updates or New features we can
use add them and update the files". The check's list had this option, whose description the lead wrote and the owner
picked: "Digital release notices — TMDB's release dates per country: tell me when a film I'm waiting for becomes
available to rent or buy digitally in Norway, not only when it reaches a streaming service." Feature description:
`docs/features/media-alerts.md`, "Digital release".

### Endpoint

**No new call.** TMDB's endpoint is `GET /3/movie/{movie_id}/release_dates` ("Get the release dates and certifications
for a movie."); we never call it on its own. The daily check already asks
`GET /3/movie/{id}?append_to_response=release_dates,videos,watch/providers&language=en-US` for every film in the library
and every bookmarked one (218), and the appended `release_dates` part of that one answer gives the cinema date (type 3)
and, since 242, the digital date (type 4). The browser's title read asks for the same part (21.12.2026, below). Same
host, same header, same path rules as every other `media-watch` call; nothing in the answer becomes an address.

### The release types (TMDB's table)

| Release | Type |
|---|---|
| Premiere | 1 |
| Theatrical (limited) | 2 |
| Theatrical | 3 |
| Digital | 4 |
| Physical | 5 |
| TV | 6 |

### Fields read (and their documented shape)

The schema: `{ id: integer, results: [{ iso_3166_1: string, release_dates: [{ certification: string, descriptors:
array, iso_639_1: string, note: string, release_date: string, type: integer }] }] }`. Appended to a film's details it is
the film's `release_dates` object, read by its `results`. Two entries of the documented example, as they are (France
shortened to its theatrical and digital lines):

```json
{ "iso_3166_1": "NO", "release_dates": [
  { "certification": "18", "descriptors": [], "iso_639_1": "", "note": "", "release_date": "1999-11-12T00:00:00.000Z", "type": 3 } ] }
{ "iso_3166_1": "FR", "release_dates": [
  { "certification": "16", "descriptors": [], "iso_639_1": "", "note": "", "release_date": "1999-11-10T00:00:00.000Z", "type": 3 },
  { "certification": "", "descriptors": [], "iso_639_1": "", "note": "Re-release", "release_date": "2019-05-15T00:00:00.000Z", "type": 3 },
  { "certification": "16", "descriptors": [], "iso_639_1": "", "note": "VOD", "release_date": "2011-09-08T00:00:00.000Z", "type": 4 },
  { "certification": "18", "descriptors": [], "iso_639_1": "", "note": "Prime Video", "release_date": "2019-07-18T00:00:00.000Z", "type": 4 },
  { "certification": "16", "descriptors": [], "iso_639_1": "", "note": "Netflix", "release_date": "2021-10-01T00:00:00.000Z", "type": 4 },
  { "certification": "", "descriptors": [], "iso_639_1": "", "note": "Disney+", "release_date": "2021-12-31T00:00:00.000Z", "type": 4 } ] }
```

| Field | What we keep |
|---|---|
| `results[].iso_3166_1` | only the entry that is exactly `NO` |
| `release_dates[].type` | only the number `4` for the digital date (and `3` for the cinema date, 218); a text `"4"` or any other value is passed over |
| `release_dates[].release_date` | its day part, when it is a real day from 1900 to 2100 (`dayOf`); the **earliest** type 4 day is the item's `no_digital_date` (`norwayDigitalDayOf`), which `media_watch_apply` checks again (`media_watch_day`: a real `YYYY-MM-DD`, else the whole batch is refused) |

In the browser, `titleFacts.digitalRelease` reads the same entry the same way for the title's facts (the notification
center's panel and the title popup: "Digital release in Norway · Out since 14.02.2027" or "Comes out 14.02.2027").

### Fields deliberately unused

- **`note`** ("VOD", "Netflix", "Prime Video", "DVD", "Re-release" in the example): free text written by TMDB's
  contributors, missing altogether on 10 of the example's 68 entries. It is never stored, shown or read to decide
  anything. Which service has the film, and whether it is to rent, to buy or in a subscription, is where-to-watch's
  answer (JustWatch's data), on the notice's panel.
- `certification`, `descriptors`, `iso_639_1`; the types 1, 5 and 6 (2 only in the browser's cinema status); every other
  country; the standalone answer's `id`.
- The film's name and poster in a notice are the library's or the bookmark's own, never TMDB's (218's rule).

### Traps

- **A country with no entry, or none of type 4:** TMDB's own example has no digital date for Norway. The item then
  carries `no_digital_date: null`, which is never a change: no notice, the stored day stays, and the panel shows no
  digital line (never "no digital date").
- **Null says two things:** "TMDB did not answer `release_dates`" and "Norway lists no digital date" are both null (as
  for the cinema date). So a date TMDB takes away stays stored, and the same date coming back is not news.
- **Several entries of one type in one country** (France's four above, not in date order): the earliest is the digital
  date. A later entry is a later service, not the release.
- **"Digital" is not "to rent or buy":** TMDB has one type for every digital release, and its own example notes them
  "VOD", "Prime Video", "Netflix", "Disney+". The notice therefore says "out digitally in Norway", never "to rent or
  buy"; the panel's where to watch says how.
- **A date in the past:** the first snapshot of a film is its baseline, so a film that came out digitally before it was
  added is never announced. A film followed before 242 gets the same silent baseline the first time its digital date
  is compared (the lead's decision, 22.12.2026: the first run after the deploy tells nothing). After that, a digital
  date first seen after its day is told only when it came at most 30 days ago (a builder's decision, 22.12.2026); an
  older one is stored and counted as out without a notice — a contributor filling in a 2019 date today tells nothing.
- **A date that moves:** ahead, a new day is news again (at most one per film and Oslo day, never a day that was news
  within 7 days — 218's flip rule), and the notice that named the old day is archived, so no unread notice says a wrong
  date. Once a date has come and was counted as out, only a **later** date that has come is told; the same day, an
  earlier one, or a flip back to a day already told is not. On the day, the "ahead" notice is archived as the "out"
  one is written: one notice, not two.
- **Dates are days:** `release_date` is midnight UTC; only its day part is used, never shifted by a time zone. The check
  runs once a day at 09:00 UTC, so "out" is told the morning of the day.
- **Contributor data:** TMDB's release dates are entered by its users and Norwegian digital dates are often missing or
  late; a film with no Norwegian type 4 entry gets no digital notice at all (its streaming arrival still comes from the
  watch providers).

## The notification center's film and TV panel and the title popup's where to watch (browser, 21.12.2026)

Both render one component, `TitleWatchFacts` (the cinema status and where to watch), on the pure
`src/features/media/titleFacts.ts`, so one title gives one answer everywhere; the panel adds the title's basics, the
next episode and the trailer.

Checked: 21.12.2026 against TMDB's own API reference examples — movie watch providers and movie release dates
(https://developer.themoviedb.org/reference/movie-watch-providers and …/movie-release-dates, example: Fight Club, 550;
read from the reference pages that day, their documented example answers, **not a live call** — no token in a
development session), and the shapes already listed above for videos and TV details. `scripts/verify-notice-media-panel.cjs`
runs the panel's parsing (`src/features/media/titleFacts.ts`) on that Norwegian example. The owner's request and the panel:
`docs/features/notifications.md`, "A film or TV notice's panel".

### Endpoints

No new endpoint and no new key. The panel reads the title popup's own cached answer (`useMovieFull` / `useTVFull`,
`qk.media.tmdbQuery('full', type, id)`), through the browser's existing path (`tmdbFetch`, `VITE_TMDB_READ_TOKEN` as
`Authorization: Bearer`), only once a notice's row is opened:

| Call | Change |
|---|---|
| `GET /3/movie/{id}?append_to_response=credits,watch/providers,videos,release_dates&language=en-US` | `release_dates` added (the panel's cinema status; the popup reads the same cached answer, so one call serves both) |
| `GET /3/tv/{id}?append_to_response=credits,watch/providers,videos&language=en-US` | none |

### Fields read (and their documented shape)

The Norwegian entry of the documented `watch/providers` example (shortened to two of each):

```json
"NO": {
  "link": "https://www.themoviedb.org/movie/550-fight-club/watch?locale=NO",
  "rent": [{ "logo_path": "/peURlLlr8jggOwK53fJ5wdQl05y.jpg", "provider_id": 2, "provider_name": "Apple TV", "display_priority": 6 },
           { "logo_path": "/dNcz2AZHPEgt4BIKJe56r4visuK.jpg", "provider_id": 426, "provider_name": "SF Anytime", "display_priority": 19 }],
  "buy": [{ "logo_path": "/tbEdFQDwx5LEVr8WpSeXQSIirVq.jpg", "provider_id": 3, "provider_name": "Google Play Movies", "display_priority": 8 }],
  "flatrate": [{ "logo_path": "/cvl65OJnz14LUlC3yGK1KHj8UYs.jpg", "provider_id": 76, "provider_name": "Viaplay", "display_priority": 4 },
               { "logo_path": "/5nECaP8nhtrzZfx7oG0yoFMfqiA.jpg", "provider_id": 431, "provider_name": "TV 2 Play", "display_priority": 20 }]
}
```

and of the documented `release_dates` example:

```json
{ "iso_3166_1": "NO", "release_dates": [{ "certification": "18", "descriptors": [], "iso_639_1": "", "note": "", "release_date": "1999-11-12T00:00:00.000Z", "type": 3 }] }
```

| Field | What the panel keeps |
|---|---|
| `title` (film) / `name` (show) | plain text (control, bidi and private characters out), at most 300 characters |
| `release_date` / `first_air_date` | the year of a real day |
| `vote_average`, `vote_count` | the average out of 10 (one decimal), only with at least one vote |
| `overview` | plain text, at most 1,200 characters (the screen shows three lines, More in place) |
| `poster_path` | a TMDB path of the notices' pattern (`NOTICE_POSTER`: a slash, up to 100 letters, digits, `_` or `-`, then `.jpg`, `.jpeg`, `.png` or `.webp`), on `image.tmdb.org` |
| `runtime` (film) | whole minutes 1–1,000 (a plan's length) |
| `watch/providers.results.<NO, else TR, else US>.flatrate / free / ads / rent / buy[]` | the first of Norway, Turkey and the US that lists a readable service (the title popup's order before 21.12.2026; any other country is never shown, and one that isn't Norway shows only after "Not streaming in Norway yet", under its own title); each `{provider_id, provider_name, logo_path, display_priority}`: a positive whole id, a plain name of at most 60, a logo of the same path pattern (else none, the name stays); sorted by `display_priority` then name, each id once per group (a later listing's logo fills a missing one), at most 12 a group. `free` and `ads` are one "Free" group (a builder's decision) |
| `release_dates.results[NO].release_dates[]` | the days (day part only) of types 3 (Theatrical), 2 (Theatrical limited, only when there is no type 3) and 4 (Digital): the cinema status, and since 22.12.2026 the digital release line (`titleFacts.digitalRelease`: the earliest type 4 day, "Comes out 14.02.2027" before it, "Out since 14.02.2027" from that day; nothing when Norway lists none) |
| `videos.results[]` | `site` = `YouTube`, `type` = `Trailer` or `Teaser`, a `key` of 6–20 letters, digits, `_` or `-` (218's pattern); `official` first, then the newest `published_at`; its `name` as plain text |
| tv `next_episode_to_air` | `season_number` 0–500, `episode_number` 1–10,000, `air_date` a real day |

### Fields deliberately unused

- **`link`** in the watch providers: no address from an answer is ever used. One link, "Offers" (named apart from the popup's own TMDB link to the title's page), at the end of where to
  watch is built from the title's own checked id and the shown country (`NO`, `TR` or `US`):
  `https://www.themoviedb.org/<movie|tv>/<id>/watch?locale=<country>` (checked 21.12.2026: TMDB answers
  `/movie/550/watch?locale=NO` with a 301 to `/movie/550-fight-club/watch?locale=NO`, the page that lists JustWatch's
  link to each service). **TMDB's API gives no link per service**, so each service is a plain label.
- **Prices:** TMDB's API has none (the option the owner picked — its description, written by the lead, which the owner
  picked, said "with prices where known"): where to watch says "prices on the service", never a made-up price.
- Release types 1, 5, 6, `certification`, `descriptors`, `note`, `iso_639_1`, other countries; video `size`, `id`,
  `iso_*`; every other provider country.

### Traps

- **An older copy on the device:** a film's answer kept from before 21.12.2026 has no `release_dates` until it is read
  again (every kept answer is read again at start, `persist.ts`); a missing part is *unknown* — the panel then shows no
  cinema part, never "No Norwegian cinema date". The same for a missing `watch/providers` part (never "Not streaming").
- **TMDB says when a film opens in cinemas, not when it stops showing:** the run ends at a Norwegian digital release, a
  Norwegian service, or 90 days after the cinema date (`CINEMA_RUN_DAYS`, a builder's decision, 21.12.2026 — a guess),
  so the words state only the dates: "In cinemas since 18.12.2026", then "Opened in cinemas 18.12.2026".
- **`language=en-US` filters the appended videos to English ones** (as for 218's check): a Norwegian-only trailer isn't
  offered.
- **Attribution:** `TitleWatchFacts` shows `JUSTWATCH_CREDIT` under its services (one credit on screen: a
  `streaming_arrival` row's own gives way while its panel is open).

## Log

### 24.12.2026 — limits
`limits.md`: the browser's reads end at 15 s; `trakt-api`'s at 10 s, tried once more. `media-watch` kept its own. In
`trakt-api` an answer without the title's own id, or without the list asked for, is a failure: a follow's check used to
drop earlier news when one page of a studio's films came back without its list.

### 22.12.2026 — re-checked against the provider
- **Owner's decision on the terms' AI and 6-month clauses (22.12.2026):** of the options the lead offered (refresh every 6 months; leave as is; keep films out of the AI), the owner picked "Leave as is". Nothing changes.

No live call (no token in a development session). One finding was acted on the same day (TMDB's logo and notice on
its Settings card); the rest is a check with no code change. Read on 22.12.2026: TMDB's guides and reference
pages (their markdown copies, each with its own `updatedAt`), the FAQ and the API terms of use.

- **Confirmed — sign-in:** the API Read Access Token as `Authorization: Bearer` on v3; "Both authentication methods
  provide the same level of access" (https://developer.themoviedb.org/docs/authentication-application, page last
  updated 27.10.2025).
- **Confirmed — rate limits:** "somewhere in the 40 requests per second range", "respect the `429`"; still no
  `Retry-After` documented (https://developer.themoviedb.org/docs/rate-limiting, last updated 20.10.2025). The error
  list has the 429 as code 25, "Your request count (#) is over the allowed limit of (40)"
  (https://developer.themoviedb.org/docs/errors).
- **Confirmed — `append_to_response`:** "20 items max" on the movie and the TV details reference
  (https://developer.themoviedb.org/reference/movie-details, …/tv-series-details); the guide itself gives no number.
- **Confirmed — change lists:** "up to 14 days at a time", the past 24 hours by default, and "100 items are returned per
  page" (https://developer.themoviedb.org/reference/changes-tv-list, …/changes-movie-list).
- **Confirmed — release types** 1 Premiere, 2 Theatrical (limited), 3 Theatrical, 4 Digital, 5 Physical, 6 TV
  (https://developer.themoviedb.org/reference/movie-release-dates), and the JustWatch credit's words (above).
- **Nothing changed in the reference:** every reference page read is stamped `updatedAt` 01.10.2025, before this
  file's checks of 23.11, 03.12 and 21.12.2026.
- **No changelog to follow:** https://developer.themoviedb.org/changelog answers 404; the FAQ says changes are posted
  "to the official documentation" and on a Trello board (https://developer.themoviedb.org/docs/faq,
  https://developer.themoviedb.org/docs/roadmap). No deprecation, new key or new limit is announced on the pages read.
- **Found — TMDB's own credit and terms** (the logo and notice, the 6-month limit on copies, the AI clause): Traps,
  "TMDB's own credit and terms". The logo and the notice were added the same day (Settings → APIs, TMDB's card); the
  6-month limit and the AI clause are not acted on.
- **New to us, unused:**
  - `GET /3/movie/changes` — the film change list, the same shape as `/tv/changes`. `media-watch` reads every film
    every day instead, which also catches a new streaming service (a change list doesn't flag one).
  - `GET /3/movie/now_playing?region=NO` — "movies that are currently in theatres", by country
    (https://developer.themoviedb.org/reference/movie-now-playing-list). Discover already asks `/discover/movie` with
    `region=NO`, `with_release_type` and a date window (`discoverModel.ts`), which says the same more exactly.
  - `GET /3/tv/{id}/season/{n}/watch/providers` — where one season streams
    (https://developer.themoviedb.org/reference/tv-season-watch-providers).
  - **Norway's digital release date (type 4)** is already inside the answer `media-watch` reads every day, but only
    type 3 is kept: a "digital release date announced or moved" notice would need no new call (the panel already shows
    the date once a title is opened). **Built the same day** — the entry below. (A correction: until then the panel
    did not show the date; it only read it to end a film's cinema run.)

### 22.12.2026 — digital release notices (migration 242)

The owner picked the option above ("Digital release notices …", its description the lead's). `media-watch` now keeps
Norway's earliest type 4 day from the answer it already reads (no new call), `media_watch_apply` tells it as the
`digital_release` notice, and the title's facts show it. The release-dates reference page and its example were read
again that day (still `updatedAt` 01.10.2025); **no live call**. Shapes, unused fields and traps: "Digital release
notices" above.
