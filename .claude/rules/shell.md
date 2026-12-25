---
paths:
  - "src/app/**"
  - "src/index.css"
  - "index.html"
  - "vite.config.ts"
  - "public/**"
---
# Shell and platform rules

Background: `docs/platform-shell.md`.

- `AppShell` is one tree for every breakpoint (rotation never remounts the page). A route change resets scroll, resets the chrome and closes the whole popup stack.
- The document never scrolls (html/body/#root fixed height); `<main data-app-scroller>` scrolls. This is what keeps pull-to-refresh reliable on an iPhone.
- Never `overflow-x: hidden` on html/body; `#root` uses `overflow-x: clip`.
- View-transition names are unique per element; all view-transition CSS and every rule for runtime-only class names live outside `@layer`. Only `shared/modals/popupGrowEngine.ts` gives an element a name in code (`popup-grow`, for the one transition), and `html[data-popup-grow]` un-names the chrome while it runs; its CSS is the engine's own `popupGrow.css` (loaded with it, plain, no `@layer`).
- `.glass-chrome`: write only the standard `backdrop-filter` (autoprefixer adds the Safari one).
- AppShell's page (Outlet) wrapper is `h-full` only on routes flagged `fullHeight` (none today; Games was until 24.12.2026); everywhere else it stays auto-height, or tall pages hide their last card under the tab bar.
- iOS zoom is prevented by `maximum-scale=1` + 16px text controls on touch; never per field.
- The service worker uses `registerType: 'prompt'`: a new version waits and reloads only in the background or after 10 idle minutes, never with a dialog open or text in a field (`swUpdateRules.ts`). It caches no Supabase responses.
- The app opens with its last answers (owner, 16.11.2026): `shared/query/persist.ts` keeps the query cache's successful reads in this browser (IndexedDB) and puts them back before the first page draws; every kept answer is marked out of date, so a start still reads everything again. One copy, for the account whose session the browser holds, at most a week old (`persistRules.ts`, `verify-query-persist`); it outlives an app update (owner, 16.11.2026: every page was slow once after every update) — a render error while kept answers not yet read again are in memory drops them and reloads once (`keptAnswersRenderError`, wired in `main.tsx`; keep both `createRoot` handlers); it goes in at the start only while the stored session's access is still running (`storedSessionIsLive`), otherwise once the real session answers — never loosen that to "any stored session"; sign-out, here or elsewhere, deletes it and empties the memory behind it (`accountState.ts`). A new query whose answer must not rest on the device (a position, a secret, a read that acts) goes on `NEVER_KEPT` in the same change (or on `NEVER_KEPT_UNDER` when only one part under a kept name is left out: a game's description and storyline), and a signed link's query uses `qk.signedUrls`; never put a token in a query's answer. A save is scheduled only for a change to an answer that can be kept (`mayKeep`): never schedule one for every cache event again. A big answer keeps on the device only what the app reads of it (`persistRules.keptData`: the library's TMDB answers, only the original language). Health's raw points and the Games library's lists are kept packed (`persistRules.packsAnswer`) and become rows only when a screen asks (`packedAnswers.ts`): `getQueryData` does not see one still packed, so "does the device hold it?" also asks `holdsPacked`, and code that writes into every cached list under their root calls `unpackUnder` first; whatever forgets the copy also calls `dropPacked`.
- **A failed read is never "nothing there"** (25.12.2026): the shell's `ReadTrouble` says it once over every page, by one rule (`shared/query/readTrouble.ts`: a database failure, on the screen, with nothing kept to show). So an api module throws the database's own error on (`if (error) throw error`) — one wrapped in a sentence is not recognised, and never turns a failure into `[]`. A read of the frame itself gets `meta: NOT_THE_PAGE`.
- The start waits for nothing it can know at once: `SessionGuard` draws the shell on a stored sign-in that is still live (`security/storedSession.ts`, a hint — the session still decides), and `main.tsx` starts the opened page's code beside the shell's (`preloadOpenedPage`).
- The opened tab page's first reads start when the app may read, not when the page has mounted (`src/features/<page>/startReads.ts`, run by `app/openedPageReads.ts`; `verify-start-reads`; `docs/platform-shell.md` → "The opened page's first reads").
  - A reads module only calls `qc.prefetchQuery` with a hook's exported `…Query()` options — never a key, query function or stale time of its own: an early read no hook takes up is one request more.
  - They run only behind the hooks' own gate and `mayStartReads` (a live stored session of the same account) — never before it, never signed out: the gate is a security decision, don't loosen it.
  - The Diary reads the day before the shown one ahead with one such module, started by its page (`diary/diaryDayReads.ts`, `useDiaryReadAhead`): only once the shown day has landed and the page is quiet, only what the device does not hold, never signed out — and one day only (the builder's decision, 22.12.2026), so a background read never starts the next (`docs/features/daily.md` → How it loads, `verify-diary-speed`).
- A new page goes in `src/app/pages.ts` (and `PRELOAD_ORDER`) and `src/app/navigation.ts`.
- A page's default tab is in its own code; another tab, window or heavy sheet is a `lazyPart` in its own `Suspense`, preloaded with `useIdlePreload` — never a static import that puts its charts in the first download. A panel the shell opens on demand goes in `shell/shellParts.ts`.
- A sheet rendered closed (per row) keeps its queries inside the open sheet.
- The app uses no Supabase Realtime: `vite.config.ts` aliases `@supabase/realtime-js` to `src/integrations/supabase/realtimeStub.ts` (16 kB gzip off every page; `verify-realtime-stub`). To use Realtime, remove the alias first; a channel throws.
- `scripts/verify-bundle-budget.mjs` guards the first download (gzip, the shell and each page); raise a budget only on purpose, in that file, with the reason in the commit. The PR check's build sets the deploy build's `VITE_*` names to placeholders, never secrets, or it measures an app without supabase-js (the script checks both).
- React Compiler is off (a builder's test, 22.12.2026 — `docs/platform-shell.md` → "React Compiler"): compiled app-wide it left Shop's Wishlist on its loading tiles and kept yesterday's date on a page open over midnight, with no error, lint finding or compiler message — components here read the clock and module variables while drawing. Read that section before switching it on, even for one screen.
- The service worker precaches every chunk on purpose (a late chunk after a deploy never 404s); never trim it to "what the shell needs".
- Back closes only the top overlay; entries left behind are passed over (`historyEntries.ts`).
- `iosViewportFix.ts` measures the standalone short-viewport gap with a fixed probe, never `innerHeight`.
