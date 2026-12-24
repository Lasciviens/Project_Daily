---
paths:
  - "src/features/games/**"
  - "supabase/functions/screenscraper-*/**"
  - "supabase/functions/esde-*/**"
  - "scripts/*esde*"
  - "scripts/esde-sync/**"
  - "supabase/functions/steam-api/**"
  - "supabase/functions/psn-api/**"
  - "supabase/functions/igdb-api/**"
---
# Games rules

Background: `docs/features/games.md`, `docs/games/screenscraper-integration.md`, `docs/esde-sync.md` (the handheld).

- `testGameModel.ts` and the other pure modules own every decision; components only render them.
- Anything Headless UI portals to `<body>` from the Games page needs the `tg-portal` class, or it loses every token.
- ScreenScraper credentials never leave the server: no ScreenScraper URL is stored, logged or returned; images go through the signed `screenscraper-media` proxy. Its shared code is GENERATED from `src/features/games/scraper/`.
- **Fix all** (Scrape → Many games) saves by itself only a match found by the game's exact file — a hash that was asked for or a verified file name, without a warning marker (`SURE_BASES`; owner, 23.12.2026, picked from the lead's options: "Sure matches only (Recommended)"); everything else waits for the owner's tap, it never replaces a game's present match by itself, and a game the owner saved by hand meanwhile leaves the run (the builder's rules). Where it runs is the owner's pick of 23.12.2026: "In the app (Recommended) — Runs while the Games page is open, and you see the progress. Simple and quick to build. It pauses when you leave and continues when you come back." — so the runner is mounted by the Games page (every section), pauses itself when Games is left, the app is hidden or One game is open, and continues by itself only from that pause; a press on Pause, a stop, and a reload or restart wait for Resume (the reload case is the lead's reading, 24.12.2026). One call to `screenscraper-sync` at a time; a call the system cut off ends as a pause, never as failures, and no game is sent to a save twice by the run. Its rules are `tgScrapeQueueModel.ts` (`verify-tg-scrape-queue`); what it keeps on the device carries the account's id, goes through `toKeep` / `fromKept` / `restoreQueue`, and is removed at sign-out.
- Storage wall: the project's Free plan stops at 1 GB. Copies stay under the budget (≤ 850 MB since 04.10.2026, checked before each write). The rest of the 1 GB is the Kobo's 130 MB. Storage keeps low-resolution pictures only (owner, 13.10.2026): nothing new uploads ES-DE originals.
- The ScreenScraper match marker is `games.ss_jeu_id`; `external_source`/`external_ref` belong to the ES-DE sync. IGDB is a separate source (`igdb_id`) that never writes titles, covers or descriptions.
- A Steam/PSN re-import refreshes play figures but only fills empty title/cover/genres/year.
- `hidden` is a play status; `finished_at` comes from the last session, not the button press.
- Loading is tiered: no new eager call on mount (the one exception: the daily library auto-sync).
- PlayStation is best-effort and unverified; wrap its surfaces in `ErrorBoundary` and guard every field.
- `psn-api`'s refresh answered without an access token is the refused sign-in: it tells the bell (`notify_service_problem(user, 'psn')`, 214) and writes nothing to `psn_tokens`; a fresh refresh token written there settles the notice (`docs/features/notifications.md`).
- Platforms left out of stats stay in the Library but out of every count (`countedGames`).
- The handheld sync uploads no picture and deletes no game (owner, 21.12.2026: "It should not upload images we can remove that one."); a missing cover shows in Needs review. On a game that exists it writes only play figures, favorite and broken, plus the existing Backlog → Playing move after 30 minutes.
- `game_play_sessions` is written only by the `game_platforms` trigger for the service role (migration 240); never insert sessions from a function or the browser.
- The sync writes only `ES-DE/collections/custom-Play Queue.cfg` on the card (plus the installer's spare copy in `ES-DE/scripts/esde-sync/`) and backups to internal storage; never a `gamelist.xml`.
- The Odin's Tasker project is `scripts/esde-sync/tasker/Lascis_Board_Sync.prj.xml`, exported from the device: a change made in Tasker is exported and committed, so the repo and the device stay the same.
