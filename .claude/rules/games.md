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
- Storage wall: the project's Free plan stops at 1 GB. Copies stay under the budget (≤ 850 MB since 04.10.2026, checked before each write). The rest of the 1 GB is the Kobo's 130 MB. Storage keeps low-resolution pictures only (owner, 13.10.2026): nothing new uploads ES-DE originals.
- The ScreenScraper match marker is `games.ss_jeu_id`; `external_source`/`external_ref` belong to the ES-DE sync. IGDB is a separate source (`igdb_id`) that never writes titles, covers or descriptions.
- A Steam/PSN re-import refreshes play figures but only fills empty title/cover/genres/year.
- `hidden` is a play status; `finished_at` comes from the last session, not the button press.
- Loading is tiered: no new eager call on mount (the one exception: the daily library auto-sync).
- A list never downloads a game's description or storyline: `api/gameColumns.ts` names every list column from the row types and reads those two as their first character (`TextStart` — test it with `hasText`, never show it); the words come from `useGameTexts` when a game is opened, read ahead for the games on screen (`hooks/gameTexts.ts`: its store is filled in place and never kept on the device — no `setQueryData` for it), and a failed read says so with Try again. The owner's own words (`play_notes`, `game_log`) are read whole by every list — never cut them. Other pages read the library through `hooks/useGameLibrary.ts`, never `useGames.ts` or `gamesApi.ts` (their first download). `verify-games-reads`.
- PlayStation is best-effort and unverified; wrap its surfaces in `ErrorBoundary` and guard every field.
- `psn-api`'s refresh answered without an access token is the refused sign-in: it tells the bell (`notify_service_problem(user, 'psn')`, 214) and writes nothing to `psn_tokens`; a fresh refresh token written there settles the notice (`docs/features/notifications.md`).
- Platforms left out of stats stay in the Library but out of every count (`countedGames`).
- The handheld sync uploads no picture and deletes no game (owner, 21.12.2026: "It should not upload images we can remove that one."); a missing cover shows in Needs review. On a game that exists it writes only play figures, favorite and broken, plus the existing Backlog → Playing move after 30 minutes — and a new file of that game as one more variant (owner, 23.12.2026: "If there is a duplicate it should match and merge with the one comes from Odin syncs"). The device's title only chooses which of the account's own games gets the variant (exactly one retro, not hidden, same title, same system; else a new game as before); it is never written to a game that exists.
- "The same game" is one rule: `normalizeTitle` in `api/esdeTitleMatch.ts`, used by the Duplicates list and GENERATED into `esde-sync` (`scripts/sync-esde-title-shared.mjs`; `verify-esde-title-match` runs both copies). Never a second title rule. A title with a letter the rule cannot fold to a–z, or over 300 characters, is `''` and never matches (dropping such letters made two Japanese titles both read "iii"). A hack, homebrew, aftermarket, pirate, unlicensed, prototype, beta, demo or sample (`isOffshootTitle`, by its bracket tags) is never matched to the original by the sync and is never a "sure" duplicate — the lead's decision, 24.12.2026; it stays in the ordinary same-title group.
- Which copy a merge keeps is the owner's rule (24.12.2026): "If Odin has sent a file about that game and it exists then it wins the duplicate merge process. If there are no Odin file than the one that have more data wins. If they are identical just merge them." — `tgSureDuplicates.ts` (`pickKeeper`), for the Duplicates list and the Compare & merge popup alike. A merge reads its copies whole by id (`useMergeCopies`), never list rows. What a merge drops is worded once (`mergeLosses`), for the list and the popup (`TgMergeReason`).
- Every merge can be undone (owner, 24.12.2026: "Undone yes"): `merge_games` writes `game_merge_journal` in its own transaction and `undo_game_merge` puts it back or says why not (migration 246). A column `merge_games` sets is added to the undo's list in the same migration; a new table that points at `games` and goes with a deleted game joins the journal's snapshot. The browser never writes the journal and never reads its `snapshot`. The preview (`tgMergeModel.ts`) and the function change together (`verify-db-game-merge-undo` compares them on a real database).
- A merge ticks no plan (owner, 24.12.2026: "merge shouldn't tick plans"): `merge_games` / `undo_game_merge` set `app.game_merge` around their write of the kept game, and `game_play_closes_plan` skips it. A new write of play figures that is not play does the same.
- `game_play_sessions` is written only by the `game_platforms` trigger for the service role (migration 240); never insert sessions from a function or the browser.
- The sync writes only `ES-DE/collections/custom-Play Queue.cfg` on the card (plus the installer's spare copy in `ES-DE/scripts/esde-sync/`) and backups to internal storage; never a `gamelist.xml`.
- The Odin's Tasker project is `scripts/esde-sync/tasker/Lascis_Board_Sync.prj.xml`, exported from the device: a change made in Tasker is exported and committed, so the repo and the device stay the same.
