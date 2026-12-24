# PlayStation Network

Checked: 22.12.2026 that `psn-api` 2.18.1 — the version `psn-api` (edge function) pins — is still the newest release
(the npm registry and the project's releases page), with its documented functions and open issues read the same day
(Log). The sign-in code itself was last read 27.11.2026, in the source of that same 2.18.1 (`src/authenticate/*.ts`,
from its published source map). Sony publishes no API documentation at all; the wider PlayStation notes (the npsso flow, the
two id systems, the playtime library) are in `docs/features/games.md`. This file starts with the 214 change
(notifications: "PlayStation needs you to sign in again").

## How we authenticate
The owner pastes an npsso (Settings → Subscriptions → PlayStation, `PsnNpssoForm`); `psn-api` (edge function) exchanges
it for an access token (about an hour) and a refresh token, kept in `psn_tokens` (service role only, 140). The function
refreshes the access token when it ends within 5 minutes. The client id and secret in the token requests are the
package's own constants (Sony's mobile app), not ours.

## Endpoints we call
| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `GET https://ca.account.sony.com/api/authz/v3/oauth/authorize` (npsso cookie → access code) | `psn-api` `connect` | the owner pastes an npsso | — |
| `POST https://ca.account.sony.com/api/authz/v3/oauth/token` (`grant_type=authorization_code` / `refresh_token`) | `psn-api` | connect; an access token that ends within 5 minutes | unknown |
| Trophy, played-games and purchased-games calls | `psn-api` | the Games page | see `docs/features/games.md` |

## Fields we read and write
| Field | Shape seen | Where it goes |
|---|---|---|
| `access_token`, `refresh_token`, `expires_in` (token answer, through the package's `accessToken`, `refreshToken`, `expiresIn`) | strings; seconds | `psn_tokens` |
| the pasted `npsso` and `expires_in` (Sony's ssocookie answer) | string; seconds | `psn_tokens.npsso`, `npsso_expires_at` |

## Fields we deliberately don't use
The token endpoint's error body (`error`, `error_description`): the package never hands it back, and Sony documents it
nowhere, so the function can't tell one refusal from another.

## Traps
- **The package never checks the token answer.** `exchangeRefreshTokenForAuthTokens` reads `raw.access_token` from
  whatever came back, whatever the HTTP status. A refused refresh token therefore arrives as an answer **without an
  access token**, not as an error — that is what `psn-api` reads as "the sign-in is gone": it calls
  `notify_service_problem(user, 'psn')`, answers `reauth_required` and writes nothing to `psn_tokens`.
- **False alarm (until 24.12.2026):** *any* JSON answer without an access token counted — a 429 (rate limit) or a 5xx with
  a JSON body too. The package shows neither the status nor the body, so `psn-api` now wraps the global `fetch` for
  Sony's own hosts (`sonyFetch`): a 429, a 5xx, no answer inside the limit or a page that isn't JSON throws a plain error
  before the package reads it, and only a real refusal (a 4xx without a token) is "sign in again" — after looking whether
  another request renewed the sign-in a moment ago. The wrap leans on the package calling the global `fetch` (2.18.1 does,
  read in its built file and run under Deno 2, 24.12.2026): look again when the version changes. At most one notice per
  Oslo day (212's dedupe).
- Before 214 a refused refresh was written back: the dead access token kept and its expiry moved an hour on.
- **If Sony stops taking the package's client id, a new npsso won't help (a risk, not seen here).** One developer
  reported on 30.09.2026 (psn-api issue #245, open, no answer from the maintainers, nobody else confirming): the
  authorize step still returns a code, but the token step answers HTTP 401 `invalid_client`, `error_code` 4102, "Bad
  client credentials" — from their own client, which they say uses the same endpoints, scopes and client constants as
  2.18.1, tested from China only. Such an answer has no access token, so by the rule above `psn-api` would say "PlayStation needs you to sign in again", and
  pasting a fresh npsso would fail the same way until the package ships new constants. If the owner ever sees that
  notice come back right after signing in, look at that issue first.

## Log
### 24.12.2026 — limits, and no false "sign in again"
`limits.md`: 15 s a read, 30 s for the sign-in (asked once; its save is repeated and checked — before, a failed save was
not noticed and could end the sign-in). Sony being down is said as such, also for the profile and a game's trophies
(which would have shown as "nothing earned"). A refused renewal looks for another request's renewal for about 33 s before
"sign in again" is said, and the sign-in follows no redirect. No call to Sony was made.

### 22.12.2026 — re-checked against the provider
No code changed; no call to Sony (no PlayStation sign-in in a development session). Sony still publishes no
documentation, so "the provider" is the community package.
- **Confirmed:** `psn-api` 2.18.1 (published 15.08.2026: only a build fix so the package's ESM entry resolves) is the
  newest on npm, the version the function imports (https://registry.npmjs.org/psn-api,
  https://github.com/achievements-app/psn-api/releases). No breaking change in the release notes from 2.11.1 to
  2.18.1.
- **Changed:** nothing we call. 2.18.0 (04.03.2026) added `getUserBlockedAccountIds`, 2.17.0 (01.12.2025)
  `getUserFriendsRequests`; both unused.
- **Watch:** issue #245 (above, Traps) — https://github.com/achievements-app/psn-api/issues/245. Not verified
  against the owner's account.
- **New to us, unused** (https://psn-api.achievements.app/api-docs/users): `getRecentlyPlayedGames` (the account's
  recently played games, 50 by default), `getBasicPresence` (online status and the game being played now),
  `getAccountDevices` (the consoles the account is signed in on), `getUserFriendsAccountIds`,
  `getProfileShareableLink`. The Games page already reads play counts, play time and first and last played from
  `getUserPlayedGames`, so none adds a fact it lacks except "playing now".
- **Not re-read:** the authenticate source (last 27.11.2026) and the trophy calls' answer shapes.

### 27.11.2026 — the refused sign-in tells the bell (migration 214)
The refresh point checks the access token, tells the bell through `notify_service_problem` (best effort, in try/catch:
a failed notice never changes the answer) and writes nothing on a refusal; a fresh sign-in written to `psn_tokens`
settles the notice. Re-read the package's authenticate source for 2.18.1.
