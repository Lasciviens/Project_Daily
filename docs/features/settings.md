# Settings, connections and subscriptions

> Moved out of CLAUDE.md on 13.10.2026.

## Connections live in one place
Every external integration's **connect / disconnect / connection status** lives in
**Settings → Subscriptions** (`/settings?tab=subscriptions` — the old `?tab=integrations` still works — renders `ConnectionsTab.tsx`; `/developer?tab=connections` redirects there). Each card also lists its subscriptions (`service_subscriptions`, migration `115`: price, cycle, renews_on, account, `requirement` `required` = the integration needs it / `info` = just FYI; pure rules in `settings/subscriptionRules.ts`, `verify-subscriptions`). The sheet reads a typed price like a shop's ("1 299,00", "1.299,00", "1,299.00" → 1299, `priceFromText`) and won't save one that isn't a number; Renews on is a `DateInput` (28.10.2026 — before, "1.299,00" saved as no price and wiped the stored one). Subscription prices carry a currency (NOK/TRY/USD/EUR) and show the other three small beneath, converted with the Home currency query (`useSubscriptionRates` reuses `useCurrencyRates`, no extra calls); the monthly total converts into one chosen currency. **Settings → Notifications** (`?tab=notifications`, 212): the way to the notification center, the push switch and where each kind of notification goes (`docs/features/notifications.md`). **Settings → Integrations and APIs** (`?tab=apis`, `apiRegistry.ts`, `ApisTab`, `verify-api-registry`) is a static registry of every external API/service: docs link, how connected, auth + secret names, direction, cadence, where used, since, limits, caveats. It is also the app's credits list: an entry may carry a `notice` its provider's terms ask the app to show, drawn on the card itself (never behind Details), with the provider's own logo when the terms ask for one (`noticeLogo`). TMDB has both since 22.12.2026: its logo (TMDB's file, unchanged, `src/assets/marks/tmdb.svg`) and "This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB." (`docs/integrations/tmdb.md` → Traps). Settings also holds **Places** (Home/Work = saved transit stops labelled Home/Work, `transitPlaces.findPlace`; Transit's To home / To work buttons use them; a stop and direction can be only one of them, so picking the other place's stop asks first — 28.10.2026, before it silently relabelled Work as Home), **Profile** (`?tab=profile`, `ProfileTab`, 20.10.2026 — owner: the profile chip "should be under settings": birth year, sex and height, `athlete_profile` migration `110`, the same `HealthProfileForm` that saves as you type; Health's header chip is gone and its Overview links here while the profile is incomplete) and **Appearance** incl. **Display size** 80–125 % (root font-size from `useThemeStore`, stamped in `index.html`; 90 % gives a 100 %-zoom laptop the next wider PageBoard step), and **Food** (`?tab=food`, `FoodTab`, 14.10.2026): one "Food · Today" card whose **Quick guess** row opens the preset editor (`QuickGuessEditor` from the Food feature — the owner's `quick_guess_items`, migration 152; a preset's form also holds its Options, migration 159, with an AI "Suggest options" that only fills the form; see `docs/features/food.md`); one bounded card, so the tab is a single 42rem-capped stack at every width (`FOOD_SETTINGS_BOARD`). Older text here saying "Developer → Connections" means this page, and nowhere else. A feature page shows
that integration's DATA; it may LINK to `/developer?tab=connections`, but it must never carry
its own connect button, disconnect button, or status widget.

Before this, the same job was scattered across three unrelated surfaces — Google in the ⚙
Settings menu, Strava inside the Training tab, PlayStation inside the Games tab — so "is X
connected?" had no single answer and reconnecting meant remembering which page happened to own
it. Moved on explicit user request.

**One narrow exception (25.09.2026, user's own call): RE-authenticating an
already-configured integration may also be offered at the point of failure.**
When PlayStation's stored session expires, the npsso paste form renders inside
the Games tab's expired panel as well as in Connections. This serves the rule's
purpose rather than defeating it — the rule exists so "is X connected?" has one
answer and reconnecting isn't a hunt across pages; recovery in place is not a
second status widget. It is bounded: the form is ONE shared component
(`PsnNpssoForm`), and first-time **connect** and **disconnect** stay in
Connections only. Extend this to another integration only if its credential can
also be revoked by the provider behind our back.

`ConnectionCard`'s `Status` therefore has a fourth value, **`expired`**: a
credential IS stored, so "Not connected" would be wrong, but the provider no
longer honours it, so "Connected" is a lie. Before this, PlayStation's card
read "Connected" off the mere existence of a `psn_tokens` row and offered
nothing but Disconnect — the one action actually needed (paste a fresh token)
was unreachable from the page that owns connections.

Two kinds of integration sit side by side there and are labelled differently, deliberately:
- **user-authorized** (Google, Strava, PlayStation, Apple Calendar through iCloud — an
  app-specific password, `docs/integrations/icloud-caldav.md`) — a real per-user credential;
  connect and revoke from here. Every Disconnect asks first — "Disconnect X?", what stops and what stays
  (`shared/modals/askDisconnect.ts`) — and says "X disconnected" (26.12.2026). Apple Calendar's card keeps connect, disconnect, status, Read, the check and the new
  password; the iPhone calendars it brings in are picked on Settings → Calendar, and one line on the card links there
  ("iPhone calendars · N of 10 in · Settings → Calendar", the count only when the list was already read in this visit;
  11.12.2026, below). While iCloud is connected, the **Invite test** card sits under
  Apple Calendar (25.11.2026, a one-off live test of invitations, migration 209 — `icloud-caldav.md`
  → The invite test); it goes once invitations are decided.
- **server-configured** (Steam, Hevy, Apple Health) — a single-user secret in Supabase Vault
  with no browser consent step at all, so the card is a read-only status readout. **Never render
  a Connect button that can't actually connect anything.** The Hevy card (14.10.2026, migration
  154) also shows the account Hevy reports ("@username · Hevy Pro · kg · km") and, when Hevy's
  workout count differs from the app's, the two counts with one button (**Fetch missing workouts** /
  **Check workouts with Hevy**) — a sync action, not a connect — and a warning line when the last
  account read failed (`docs/integrations/hevy.md`).
  The Google card (15.10.2026, the one-item change) also has **Convert old items** — shown
  connected or not, since it changes only the app's data: a sheet counts what would change first
  (future slots with no task become items Daily can tick; past slots stay as they are; tasks with a
  slot and repeating plans are already one item) with a few examples, and only **Convert** applies
  it (`useConvertPreview` / `useConvertOldItems`, which reports with its own Undo); nothing is
  deleted (`ConvertOldItems.tsx`). Since Google Calendar went (25.11.2026) the card is Google Tasks'
  only: its description says so, "Add plans to Calendar" and the line saying when Google Calendar
  changes were last read back are gone (`docs/features/planning-calendar.md` → Google Calendar went).

Load-bearing details:
- `GOOGLE_SCOPES` (`src/features/calendar/googleScopes.ts`) is the ONE definition of the Google
  consent list — the scope array used to live inline in `SettingsMenu.tsx`. Since 25.11.2026 it is
  `tasks` only (the Calendar scopes went with Google Calendar). Adding a scope = append there + one
  re-consent; never hard-code a second copy.
- **`useAutoRefreshCalendarToken()` runs in `useAppBootstrap()`** (called once by `AppShell`, through `AppBootstrap` once the sign-in is confirmed, on
  EVERY shell route) — never on the Connections tab, which would reduce it to "refreshes only
  while that tab is open".
- `StravaWidget` is reused WHOLE inside its card (it owns the OAuth-redirect handling, sync and
  disconnect) rather than reimplemented — one Strava code path, just one home for it.
- The ⚙ menu (avatar) holds the theme switch, accent swatches, Notifications, then links to
  Connections and Developer, and Sign out; the phone More sheet reuses the same pieces.
  `/developer?tab=connections` is deep-linkable.
- Layout (`developerBoards.ts` → `CONNECTIONS_BOARD`): column stacks at every width (the PlayStation
  card is tall whenever its npsso form shows) — one list on phones and tablets; from the laptop two
  labelled columns ("Signed in from here" / "Configured on the server"); from 1920 the accounts use a
  42rem main track and the server-side cards sit in 19–22rem columns.

## Calendar (Phases 2a–2c and 2b-3a, 29.–30.10.2026)
**Settings → Calendar** (`CalendarTab.tsx`, `?tab=calendar`) holds the app's calendars in Apple Calendar, one per area — Training, Work (with Projects), Personal (tasks, repeats), Games (31.10.2026), Media (episodes, films), Football. For each: the calendar's **name**, the **emoji** in front of its events' titles, its **colour**, a **default alert** (None, at the start, 5–120 min, 1 day before, or **Custom…** — any whole number of minutes up to four weeks, owner 30.10.2026) and **In use**. The owner asked for every such choice to be a setting ("other settings that you are coding but I couldn't change without asking you"), so these are only defaults (`calendar/areas/calendarAreas.ts`; no area has an alert by default since 31.10.2026 — owner: "off by default"; a setting saved earlier keeps its value). Stored in `calendar_prefs` (172: one row per account, audited, owner lock), read through `readCalendarPrefs` (a wrong value falls back to its default; `verify-calendar-areas`). **A short view first** (owner, 10.11.2026: "a short view first, with the details when a part is opened"): each area is one line — its colour, emoji, calendar name, where its events show (Google Calendar / Apple Calendar / not in use) and its state (Calendar ready, Not made, No calendar yet, Off) — that opens its settings below it, one part at a time; a problem on a closed area still shows under its line. Below the areas, **Every Apple Calendar event** (2b-3a, 177; one line — "Your notes + a link to the app · no all-day alert" — that opens the same way): what an event's notes carry (your notes + a link to the app — the default —, notes only, the link only, or no notes; every event still links to its day in the app) and an **all-day alert** (none — the default —, on the day or the day before, at a time). An alert "None" carries Apple's no-alert marker, which asks the iPhone not to add its own default alert (*to confirm live*). A change to either re-sends every event already in Apple Calendar, and the save says they update in the background. Google Calendar's events don't use these.

One button does it all: with changes it saves them and then brings Apple Calendar up to date (**Save**); without changes it makes what's missing (**Create**) or re-applies names and colours (**Update**). Each label is one word (short buttons, owner 24.11.2026; 1–2 words since 14.12.2026 — before, "Save and update Apple Calendar", "Create in Apple Calendar" and "Update Apple Calendar") with a tooltip that starts with it and says what it does ("Update Apple Calendar: puts these names and colours …") and, for the Apple ones, that it doesn't bring iPhone events in — that's the iPhone calendars card (11.12.2026; the owner's Dev Request of 07.12.2026, point 5: "“Update Apple Calendar” [9] what does it do?"). On a phone the tab is one 42rem-capped list (the app's calendars, the iPhone calendars, the item screen); from the laptop step on, the iPhone calendars card stands beside the app's calendars and the item screen (`CALENDAR_SETTINGS_BOARD` step 2, like Notifications; THEME §6: wide screens add columns). Not connected to iCloud, it only saves (the card links to Settings → Subscriptions; while the connection is loading or can't be read it never says "connect"). The inputs stay locked until the saved settings have loaded, and only the areas edited are sent over the saved ones. A calendar not made is named on its row, in a warning toast, and as the iCloud row's last problem (so a reload still says why). A calendar switched off stays in iCloud as it is. Each area also has **Shows in: Google Calendar / Apple Calendar** (2b-2, `docs/features/calendar-plan.md`; Apple only once iCloud is connected; an area not in use stays on Google). Changing it turns the button into **Move**, which opens a popup first: what each switched area moves ("12 events and 2 repeating plans", to Apple *from today on* or *every day*), how (the new copy first, then the old one goes), then **Move** saves, makes the calendars, moves, and shows "Moving… 8 of 14"; one line says where everything is now, a warning when something stayed behind. A move that fails before anything moved puts the settings back as they were. A calendar renamed or recoloured on the iPhone comes back here by itself (2c), unless a change made here hasn't reached Apple yet. The iCloud card in Subscriptions says "Password not encrypted yet" until the password is sealed, when it last worked (the shared line, below; until 24.12.2026 "Changes from Apple Calendar: last read …") and any problem reading a calendar, how many events couldn't be sent yet and why ("2 events not sent to Apple Calendar yet — Has invitees…"), and — where something failed, or while the password isn't sealed — **New app password**: a new app-specific password for the Apple ID already connected (Apple ends the old one when the Apple ID password changes); its calendars and read-back stay. Connecting, and a new password, need a password sign-in to the app in the last 10 minutes (security check, 30.10.2026); the card says so before the form, since Apple shows a new password only once.

**iPhone calendars** (a card under the app's calendars, 11.12.2026; `ImportCalendarsCard`, `docs/features/icloud-import.md` §7): the iPhone calendars that come into the app — pick up to 10, each one's category, the held deletes and the repeating events to answer — shown only while iCloud is connected (not connected, the tab shows no list and the line above links to Subscriptions). It was on Subscriptions' Apple Calendar card until the owner, after a screenshot of this tab with "there are nothing here..", chose the lead's proposal "Move it to Calendar (Recommended)" (11.12.2026). The import's notices open here (`/settings?tab=calendar&series=<uuid>` for a repeating event's sheet); an older push's `tab=subscriptions&series=` opens here too.

**The item screen** (a card under the calendars, 10.11.2026 — owner's answer 4 in `docs/features/item-screen-plan.md`): **Show where each field goes** — a switch, saved at once ("The item screen shows where each field goes"), that puts a small Apple, Google or app mark on each row of New Item / Edit Item (`docs/features/planning-calendar.md` → The item screen). On by default. It is kept in the same `calendar_prefs.prefs` document as `showMarks` — no migration: `readCalendarSettings` reads it beside `readCalendarPrefs` (outside the `<calendar-areas>` block, so `icloud-calendar`'s copy never sees it and nothing is sent to Apple again — 177's trigger compares only the notes, the all-day alert and the areas), every save of the calendars keeps it (`saveCalendarPrefs` writes it back; `saveCalendarPrefsChanges` takes it from the form only when the form changed it), and 176's read-back of a renamed calendar changes only `areas`. One setting for every device of the account, like the rest of the page.

## Trakt: titles to match (23.11.2026)

The Trakt card in Settings → Subscriptions has a **Titles to match** part (connected only; `TraktMatchList`): the Trakt titles with no TMDB id, each with **Pick match** (a title + year search, a short list with poster, year and overview, **Save match** — "Matched to X — the next sync links it · Sync now · Undo"), and **Matched by you** with **Change** and **Remove** (asks, then "Match removed · Undo"); each matched row says where it stands (Waiting for sync, Linked, or why the pick was not used) and that changes here don't go to Trakt for that title. The save is read by the next 30-minute sync (a fingerprint of the picks makes it pull). A warning line shows when the server has no TMDB read token. This is data and a pick, not a connect or disconnect, so it fits the Connections rule. Details, security notes and the table: `docs/features/media.md` → Trakt matching.

## Last worked (248, 24.12.2026)

> Owner, 24.12.2026: "Continue to make the connections, apis and integrations better and bullet proof". The line on each
> card was the lead's offer; the owner's answer on how the app should tell: "In the app plus one push to my phone". "Skip
> Strava".

- **One line, one component:** each watched card says **Last worked 24.12.2026 14:30**, or **Stopped · last worked
  21.12.2026 14:30** in the warning tone, or "Has not worked yet" (`LastWorked`, rendered by `ConnectionCard`'s `watch`).
  Google Tasks, Apple Calendar and Trakt say **Not fully synced since 21.12.2026 14:30** instead of "Stopped": one
  calendar, one kind of data or one change can fail while the rest goes on. "Last worked" is always the last time all of it
  went through, so it can be older than the last run ("The last sync failed" stands under it; for a Trakt import that
  only stopped early, "The import is not finished yet": 25.12.2026).
  Under Google's "Not fully synced since …" stands the change that waits, by its task's title: "Waiting: Buy milk", or
  "3 changes waiting, first: Buy milk" (25.12.2026; `WaitingForGoogle`, read from
  `google_tasks_outbox` only while that line is there; tried and still not at Google, 248's own rule).
  Its tooltip says how long the connection may be silent. The database decides (`connections_status()`, 248), from the
  same function as the daily check and its notice (`docs/features/notifications.md` → A connection that stopped, with the
  table of what counts as "worked" and the days).
- Google, Trakt and Apple Calendar said it in words of their own before; those are gone, and what they said besides stays:
  Google's failed or partial run ("Sync failed …", "Not everything synced: …"), Trakt's last error, each Apple calendar's
  problem. The Kobo's "Last sync" is this line now too; its new reading rows stay a fact.
- `known` is the time the card reads for itself. It never overrules the database's answer; when it moves (**Sync now**, a
  disconnect) the database is asked again, and it is all there is when the connection is not watched.
- **Runs by itself** (`WatchedCard`): the watched things with nothing to connect — the Odin 3, the day notes, the film and
  TV news, the Shop prices — a line each, only for what is set up. The day notes are here and not on the Anthropic card,
  which is about the key (a builder's decision).
- **No line:** PlayStation, Steam, IGDB, Hevy (nothing in it says "it works" on a quiet day) and Strava, whose card is as
  it was.
- **The note on top** says when the daily check itself has not run for two days, or when the times could not be read.
- A notice's address names its card (`&card=<code>`, `useCardLanding`): the card is brought to the top and held there while
  the cards above it load, until the page is touched, at most three seconds. Another tab drops `card=`.
- The answer is never kept on the device (`persistRules`): "Stopped" is only true at the moment it is read.

## Anthropic card (21.11.2026)

Settings → Subscriptions has a read-only **Anthropic** card (the Claude layer's key is set on the server, so there is no Connect button). It says "Key set" or "Key not set" from the `claude` function's `describe` answer and links to Developer → AI. Gemini is out of the service lists (`apiRegistry.ts`, `subscriptionRules.ts`); a stored `gemini` subscription row (free text, never a code value) shows the plain word "gemini" and keeps its data: phase 5 did not delete it (the owner's own record of what he paid; delete it in Subscriptions if he wants).

## Notifications tab and the Claude key's dates (212, 26.11.2026)

**The notification center** (owner, 21.12.2026: "I need you to categorize my notifications and create a notification
center under settings"). The lead answered that the center (`/notifications`, the bell's See all), its types and their
settings already existed; the owner chose "Center grouped + in Settings (Recommended)": "The center lists notices
grouped under category headings (Films & TV, Supplements, Sign-ins…) with counts, and Settings gets a "Notification
center" entry that opens it. Its settings per category sit on the same screen. The bell still opens it too." So the tab
opens with a **Notification center** entry — one row, "Every notification, by type", the unread count and a chevron —
that opens `/notifications` (the lead's choice: an entry, not the center inside the tab, so the center keeps one
address — the bell, a push and Settings all open the same page). There each type heading has ⚙, which opens that
type's rows of **What the app tells you** below (`NoticeGroupChannels`, one component for both). On a phone the entry
comes first, then Devices and the kinds; from the laptop step the entry sits over the kinds, Devices beside them.

**Settings → Notifications** (`?tab=notifications`, `NotificationSettingsTab`) holds the **Devices** card — this
device's push switch (it was the Appearance tab's second card; Appearance now has only Look; on a computer it says
"Pushes go to mobile devices only") and every device with notifications on, each with Remove and Undo (223,
`docs/features/notifications.md` → Devices) — and every kind of notification with where it goes —
In app, Now, Morning or Weekly. The **Anthropic** card has the Claude key's dates: Made on (default today), Lasts (days
or months), an optional Last 4, the end day shown before the save, Save and Clear (asks, then Undo). The app warns 14, 7
and 1 days before the end and when Anthropic rejects the key; the key itself is never read. Details:
`docs/features/notifications.md`.

**A renewal's warning** (254, 26.12.2026, `docs/features/dates.md`): a notice 3 days before a subscription renews, 14 days before too for a yearly one. It opens the subscription's popup (`subscription`, by id; a push through `?tab=subscriptions&sub=<uuid>`), which says "Next one 27.01.2027" under **Renews on** once the stored day has passed; the stored day itself stays as typed.

## Open question: Connections vs Subscriptions (owner, 13.10.2026)

The owner said Settings → Subscriptions should hold only what they subscribe to ("Google is not a subscription, it's an integration") and wants to decide the split in a later session. Proposal from 13.10.2026, not built:
- **Connections** — every integration: signed in from here (Google Tasks, Strava, PlayStation, Trakt) and set up on the server (Steam, IGDB, Hevy, Apple Health via Health Auto Export, Kobo).
- **Subscriptions** — only `service_subscriptions` rows that are paid or renew (likely Hevy Pro, PS Plus, Trakt VIP, Strava, Google One, the ScreenScraper membership, the Supabase plan, Anthropic, Health Auto Export premium); a Connections card may link to its plan.
- Questions for the owner: free accounts that renew (the IGDB/Twitch developer app, a free ScreenScraper account, the Steam API key) — Connections only? Is Health Auto Export a subscription or a one-off purchase? Rows with the cycle "Free" — their own group on Subscriptions, or moved?
- **A subscription's own service name is stored as typed** (29.12.2026, "Norsk Avis"); only a known service is stored by its key (`KNOWN_SERVICES`), and every comparison goes through `serviceKey`.
- Traps: Strava's return address (`REDIRECT_URI` in `stravaApi.ts`) and `traktCallback.ts` land on `#/settings?tab=subscriptions`, so that address must keep opening their cards; about ten in-app links point at `tab=subscriptions` (`SettingsMenu`, `MoreSheet`, `StravaTab`, `ListsView`, `ListDetail`, `SteamTab`, `PlayStationTab`, `EditCalendarEventModal`, `INTEGRATIONS_PATH` in `apiRegistry`, the `DeveloperPage` redirect).
