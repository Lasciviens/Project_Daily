---
paths:
  - "supabase/functions/**"
  - "supabase/config.toml"
---
# Edge function rules

Each function's purpose, auth and secrets: `docs/backend/edge-functions.md` · secrets and env: `docs/backend/environment.md`.

- Deno: `import`, no Node built-ins. Every function is self-contained — no `_shared/` imports (a Dashboard deploy can't bundle them).
- Pick one auth model and match `supabase/config.toml`:
  1. Browser: `supabase.auth.getUser(token)` in code, then the function's own `isAppUser(user.id)` copy (copied verbatim; `verify-owner-lock` compares the copies).
  2. Third-party webhook: the sender's own `Authorization: Bearer <secret>`.
  3. Device or cron: a header secret (`x-phone-secret`, `x-cron-secret`, `x-sync-secret`, …) compared with the configured value; the function then acts as `HEVY_USER_ID` with the service role.
  A function can have two callers of different kinds (`claude`: the app's token and a device function's credential in `x-claude-server-key`, an HMAC derived from the service key, never the key itself): then both are checked in code before the body is read, and the device path is limited to what that device needs.
  Models 2 and 3, and anything called without a JWT (an `<img>`, a feed fetch), must be listed in `supabase/config.toml` with JWT verification off — a missing entry turns verification on at the next deploy and the call is refused before our code runs.
- Fail closed: a missing secret rejects the request. Compare a header secret in constant time — the function's own `sameSecret` copy, never `===` (`verify-secret-compare`). Never log a secret, a header value or a diff of the two.
- Secrets come from `Deno.env.get(…)`. Supabase keys only through the function's `<supabase-keys>` block — `serviceKey()` / `publishableKey()` (the new `sb_secret_`/`sb_publishable_` keys, legacy JWT keys as the fallback; `verify-supabase-keys`) — never `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_ANON_KEY` directly (no function names it outside the block). A cron job reads its secret from Vault inside the SQL job; the function reads the same value from its environment.
- CORS: allow the origin, list every custom header in `Access-Control-Allow-Headers`, answer the OPTIONS preflight.
- Keys go in headers (or a form body, as OAuth token requests take them) — TMDB's v4 read token is `Authorization: Bearer` (`TMDB_READ_TOKEN` in `trakt-api`, `VITE_TMDB_READ_TOKEN` in the browser: a missing or wrongly shaped value stops the call with a plain message, never a fallback to a key in the URL); if the API demands the URL, use `fetchHidingUrl` so an error names the service, not the URL. A fetch of a URL someone supplied goes through `isPrivateHost` and `resolvesToPrivate` (its name's A/AAAA answers: a private or failing answer refuses; a runtime with no lookup keeps the hostname check) and re-checks every redirect. `news-proxy` (no caller check) fetches with `redirect: 'manual'`, re-checks its allow-lists on every hop (≤ 3), answers pictures only as `image/*`, and caps both answers (`verify-ssrf-guard`).
- Imports pinned to exact versions (`npm:@supabase/supabase-js@2.118.0`, `npm:psn-api@2.18.1`, `npm:web-push@3.6.7`), never `@2`/`^2`; packages come from npm (`npm:`), never esm.sh — an esm.sh outage stopped the 26.10.2026 deploy (`verify-supabase-keys`).
- Duplicated code is deliberate and must change together:
  - The Hevy upsert logic is inlined in `hevy-sync`, `hevy-initial-sync`, `hevy-incremental-sync` and `hevy-api` — change all four (import → end marker; `verify-hevy-api` compares them).
  - Sections marked GENERATED (`// <ss-shared>`, Trakt plans, `readingSync`/`opdsFeed`, `// <icloud-shared>` — the calendar event rules in `icloud-calendar`, `// <item-fill-shared>` — ✨'s field check in `claude`) are edited at their `src/` source and regenerated with `scripts/sync-*-shared.mjs`.
  - Hand-mirrored copies (`<calendar-areas>` in `icloud-calendar` from `calendarAreas.ts`, `articleExtract`, `priceRead`/`fxNorgesBank`, the media reminder rules, the sleep merge in `claude`'s `week-facts`/`phone-gateway`) change in the same PR as their source; their verify scripts compare them.
- `supabase/functions/claude/index.ts` is generated from the parts in `supabase/claude-src/` by `scripts/build-claude-function.mjs` (`--check` in CI): edit a part, rebuild, never the generated file; only `provider-anthropic.ts` touches the SDK.
- A sync function whose service refuses the stored sign-in calls `notify_service_problem(user, '<service>')` (212, best effort, a service code only — the database builds the notice; `verify-notifications` lists the callers). Only a refusal whose shape is documented counts (Strava: 401 only, `docs/integrations/strava.md`; PlayStation, where Sony documents nothing: `psn-api` 2.18.1's refresh answered without an access token — and then nothing is written to `psn_tokens`, 214; its false alarms in `docs/integrations/playstation.md`). The notice call never changes the function's answer (try/catch or a checked `error`). A name a push carries goes through `noticePushSubject`. Every push is a notification row first (217): only `push-send` signs one, its every path is the cron secret's, and it takes no title, body or address from a caller; another function writes a notice and asks it for `{ trigger: 'notifications' }` (`.claude/rules/notifications.md`).
- Deploy is automatic on merge after the migrations; never deploy by hand.
