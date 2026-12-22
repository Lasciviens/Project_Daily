---
paths:
  - "src/features/home/**"
  - "supabase/functions/news-*/**"
---
# Home rules

Background: `docs/features/home.md`.

- The daily brief is rule-based (`briefRules.ts`): the same data always gives the same text; no AI call. The phone's brief is the same rules (`<brief-shared>` copy in `phone-gateway`, `sync-brief-shared.mjs`). The Weekly report card is the one AI text on Home (owner, 22.11.2026): it shows only a finished report, keeps its room (`KeepRoom`), shows four of the week's figures in one row from the saved facts (`reportHeadline` in `reportTiles.ts`; never the model's text; no percent without a visible basis; the card imports nothing heavier, so Home's budget holds), and the daily brief never reads it.
- One layout per breakpoint (`useBreakpoint()`), so no hidden copy keeps fetching. Collapsed widgets disable their queries.
- Nothing on Home navigates by itself; only an explicit "Open …" link does.
- A glance tile's corner art (`GlanceArt`) stays in the band above the tile's first line, so it never sits under text and adds no height (`verify-glance-art`).
- A control inside a glance screen (a field, a picker, a button — or a menu portalled out of it) never opens the tile's detail or starts a drag; its fields are `select-text`; screens not showing are `inert`, so Tab never lands in a hidden field. A new screen keeps the tile's height (a phone row's track is 45–56px, the laptop glance row's 50px).
- Line cards up through the board, never through content heights: the split laptop board is PageBoard `rows` — brief | transit, then week | tasks | weather, each card stretched to its row's tallest, content top-aligned — and the glance row lies on the board's own tracks (`GLANCE_ROW_TEMPLATE`). Independent column stacks only line up by luck (`verify-page-board`).
- One currency converter: the Money tile's Convert screen and the Currency popup/widget's Convert tab render `CurrencyConverter` (logic in `api/currencyConvert.ts`, `verify-currency-convert`); it stores nothing.
- Geolocation never prompts on opening the app: the phone is asked only when it already allows it, or after Near me / Use my location (`useAskLocation`); otherwise the saved Home place, else Oslo — a fallback counts as a success, never as the user's real position (`source === 'gps'` is).
- Home shows a day once: one card (`HomeDayCard`) — the week strip, the picked day as Daily's `DayAgenda`, then the quick add (the card's one Add). Never a second list of the day, never a second Add.
- Place search is EnTur's geocoder v3 through the one `<entur-geocoder>` block (`enturGeocoder.ts` — `verify-entur-geocoder`); `countries=no` is lowercase. EnTur facts: `docs/integrations/entur.md`. A stop's kinds are words from that doc's table (`stopKinds`), never Entur's codes; a result's second line is `placeLine` in every place search (transit, the Add sheet's Location); the results list is anchored (portalled), never `absolute` inside the card that clips it.
- A glance tile's ‹ › (`ScrollPager` inline, a mouse or trackpad only) sit on the dots' 16px line: the tile keeps its height.
- Transit (EnTur): only GraphQL fields verified live; quays are grouped by their raw NSR id (a roadside stop's `publicCode` is an empty string); filter departures, not groups.
- Transit's vehicle line (EnTur Vehicle Positions) belongs to the popup: its code loads lazily through `VehicleSlot`, never by a plain import from a file Home's card uses; one reader per list asks, only while the popup shows it, twice a minute at most; no vehicle known means no line and no kept room; nothing of it is kept on the device; every word on screen comes from `vehicleRules`, never from Entur's text (`verify-entur-vehicles`).
- Entur reads never retry a 429 (`enturRetry`; a read that repeats waits `ENTUR_QUOTA_WAIT_MS`), and a search's position hint is the phone's own position from the cache, cut to two decimals — never a prompt, never the saved Home or the Oslo fallback (`verify-entur-quota`, `verify-entur-geocoder`).
- Weather: the same position asks MET at most every 30 minutes inside the Nordic box and every 3 hours elsewhere (MET's terms, revised 05.11.2026; `weatherWaitMs`, the box is the app's own approximation and stays inside the region). Every read goes through the one `weatherReader` in `useWeather` — never `fetchWeather` from a screen, never a `staleTime` or timer under the wait; inside the wait it returns the last answer with no request, and a Refresh a person taps says so ("Forecast is current · checked HH:MM", `useWeather().refresh`) instead of spinning. The answers stay in memory only, by position: sign-out empties them (`forgetWeather` in `clearAccountState`; a new holder of weather answers registers with `onForgetWeather`) (`verify-weather-wait`).
- A screen that shows open data says where it comes from, once, as its last muted line with the licence as a link (`DataCredit`): the weather details ("Weather data: MET Norway · CC BY 4.0") and the transit popup ("Transit data: Entur · NLOD"). Both licences ask for it.
- `articleExtract.ts` is hand-mirrored into `news-article` (`verify-article-extract`).
