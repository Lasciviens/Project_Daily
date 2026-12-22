# Strava

Checked: 22.12.2026 against Strava's own pages — docs only, no call with a token: developers.strava.com/docs/changelog,
/authentication, /rate-limits, /webhooks, /getting-started and the swagger (`/swagger/swagger.json`, `activity.json`,
`fault.json`); the API Agreement (strava.com/legal/api) and the API Policy (strava.com/legal/api_policy), both "Effective
Date: June 1, 2026"; Strava's announcement of 01.06.2026 and its API FAQ (communityhub.strava.com).
Older notes on the Strava connection are in `docs/backend/edge-functions.md` (`strava-auth` / `strava-activities` /
`strava-disconnect`) and `docs/features/training.md`; this file starts with the 212 change (notifications).

## How we authenticate
OAuth 2 (Settings → Subscriptions → Strava). `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET` are edge-function secrets; the
access and refresh tokens are in `strava_tokens` (service role only). `strava-activities` refreshes an access token that
ends within 5 minutes. API calls send the access token in the `Authorization: Bearer` header; the revoke sends the client
id and secret as HTTP Basic auth.

## Endpoints we call
| Endpoint | Called by | When | Limits |
|---|---|---|---|
| `GET https://www.strava.com/oauth/authorize` (`scope=read,activity:read_all,profile:read_all`, `state`) | the browser (`stravaApi.buildStravaOAuthUrl`) | Connect | — |
| `POST https://www.strava.com/oauth/token` (`grant_type=authorization_code`) | `strava-auth` | the code Strava sends back | a code works once |
| `POST https://www.strava.com/oauth/token` (`grant_type=refresh_token`) | `strava-activities` | an access token that ends within 5 minutes | — |
| `GET https://www.strava.com/api/v3/athlete/activities` (`per_page`, `before`, `after`) | `strava-activities` | the app's Strava sync (the newest 50) | per app: 100 requests / 15 min and 1,000 / day (the default "non-upload" limit, 22.12.2026); 429 over it |
| `POST https://www.strava.com/oauth/revoke` | `strava-disconnect` | Disconnect | 200 with an empty body, also for an unknown token |

## Fields we read and write
| Field | Shape seen | Where it goes |
|---|---|---|
| `access_token`, `refresh_token`, `expires_at` (token answer) | strings; `expires_at` Unix seconds | `strava_tokens` |
| `athlete.id`, `athlete.firstname`, `athlete.lastname`, `athlete.profile_medium` (token answer at Connect) | not confirmed here (read since before this file) | `strava_tokens` (`athlete_id`, `athlete_name`, `athlete_avatar`) |
| Activity `id`, `name`, `type`, `start_date`, `distance`, `moving_time`, `total_elevation_gain` | the swagger's `SummaryActivity`: integer, strings, numbers (metres, seconds) | `strava_activities` (`type` mapped to run / cycling / walk / swim / yoga / other; pace computed from distance and moving time) |
| Activity `average_heartrate` | not in the published `SummaryActivity` model (22.12.2026); read only when it is a number | `strava_activities.avg_heart_rate` |

## Fields we deliberately don't use
The error body of a refused refresh (see Traps): not read until its shape is confirmed.
Not read, nothing decided (22.12.2026): the token answer's `scope` and `expires_in`; an activity's `sport_type`, `id_str`,
`device_name` and the rest of `SummaryActivity`.

## Traps
- **Refresh tokens rotate.** "The refresh token may or may not be the same refresh token used to make the request", and
  "once a new refresh token is returned, the older refresh token is invalidated immediately". The function stores the
  newest one on every refresh (212's settle trigger reads that write as "the sign-in works again").
- **A refused refresh token's answer is not documented.** The docs say tokens invalidated by deauthorization get
  "401 Unauthorized"; an error answer is a `Fault` (`message`, `errors[]` of `{resource, field, code}`), but no example
  for a bad `refresh_token` is given (26.11.2026; still none on 22.12.2026). A 400 with `errors[].field = 'refresh_token'`,
  `code = 'invalid'` is reported elsewhere but not confirmed here, so since 212 only a **401** makes the "Strava needs
  you to sign in again" notice. Confirm a live 400 body before reading it.
- **The API host changes — code change due before 01.06.2027.** The changelog (01.06.2026): "The API base URL is changing
  from https://www.strava.com/api/v3 to https://api-v3.strava.com. The new base URL will be available starting January 4,
  2027". The announcement of the same day, under "Effective June 1, 2027 — Technical changes required": "Authorization
  tokens must be sent in request headers (not form params). The API base URL is changing from
  https://www.strava.com/api/v3 to https://www.api-v3.strava.com." The two name different hosts, and no page says
  whether the `/api/v3` path stays or whether `/oauth/*` moves (the authentication page still names
  `https://www.strava.com/oauth/token` and `/oauth/revoke`; a developer's question about it, 12.12.2026, has no answer).
  One call is affected: `strava-activities` → `/api/v3/athlete/activities` (and the host in
  `src/features/settings/apiRegistry.ts`). Our access token already travels in a header; whether the sentence also
  covers the `client_secret` and `refresh_token` we send in the body of `/oauth/token` (the docs' own examples send
  them as parameters) is not said. Don't guess the host: read the changelog again after 04.01.2027 and try the new
  one before changing it.
- **`/oauth/deauthorize` ends 01.06.2027.** `/oauth/revoke` "will be the only endpoint supported for deauthorization
  effective June 1, 2027"; `strava-disconnect` already calls it the documented way (Basic auth, `token`,
  `token_type_hint`).
- **`type` is deprecated.** The swagger says of an activity's `type`: "Deprecated. Prefer to use sport_type" (the changelog
  since 15.06.2022: "type will still be supported"). `mapStravaType` reads `type`; the sport types added in 2026
  (Padel, Dance, Hybrid Racing …) exist only as `sport_type`.
- **The athlete can untick a scope.** The token answer has a `scope` field since 23.04.2026: "This may differ from the
  originally-requested list if the athlete unchecked any of the requested scopes". `strava-auth` doesn't read it, so a
  connection without `activity:read_all` looks connected and syncs less.
- **Rate limits are per app** (developers.strava.com/docs/rate-limits): overall 200 requests / 15 min and 2,000 / day;
  "non-upload" (every call we make) 100 / 15 min and 1,000 / day; windows reset at :00 / :15 / :30 / :45 and at midnight
  UTC; over a limit is a 429. Usage comes back in `X-RateLimit-*` and `X-ReadRateLimit-*` headers, which we don't read.
  A new app is in "Single Player Mode" (athlete capacity 1).
- **Strava's terms and what we store — the owner decides (the API Policy, effective 01.06.2026).** The policy's words:
  §6.2 "You may not retain Strava Data in your cache for longer than seven (7) days"; §6.3 "Deletions must be reflected
  in your Developer Application expeditiously but in all cases within forty-eight (48) hours"; §2.5 "You must delete all
  Data about an end user … upon the end user's termination or cancellation of the Developer Application's access";
  §5.3 no use "in connection with the development, training, evaluation, or operation of any AI Application",
  including "ingestion into a context window"; §3.3 Standard Tier apps need "an active Strava subscription" (the
  getting-started page: "A Strava subscription is a prerequisite for creating an app"). What the code does on
  22.12.2026: `strava_activities` rows are kept with no end date; a sync only upserts the newest 50, so an activity
  deleted on Strava stays here; Disconnect deletes `strava_tokens` only. No Strava row reaches a model: `claude` and its
  job sources never read the table, and `phone-gateway` only counts the week's rows for the brief, which is fixed
  rules, not an AI job. **Never add Strava data to an AI job's input.**

## Log
### 22.12.2026 — re-checked against the provider
- **Owner's decision on the API Policy (22.12.2026): "Strava is not actively in use. Skip for now".** Nothing changes: the stored activities stay. (The lead's note, not the owner's: the host switch has a provider deadline of 01.06.2027, so it comes up again before then or when Strava is used again.)

Docs only (no call with a token); nothing below is built.
- **Confirmed:** OAuth as we use it — `www.strava.com/oauth/authorize`, `/oauth/token`, the rotating refresh token
  (both quotes above are still on developers.strava.com/docs/authentication), access tokens last six hours, the
  `/oauth/revoke` call, the scopes `read`, `activity:read_all`, `profile:read_all`; `GET /athlete/activities` with
  `before`, `after`, `page`, `per_page` (the swagger still has host `www.strava.com`, basePath `/api/v3`); the `Fault`
  model.
- **Must act — the API host changes**, new host from 04.01.2027, required by 01.06.2027; the two official pages name
  different hosts (Traps). https://developers.strava.com/docs/changelog/ ·
  https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428
- **Must decide — the API Policy of 01.06.2026** against what we store (seven-day cache, deletions within 48 hours,
  delete on disconnect, no AI use): Traps. https://www.strava.com/legal/api_policy · https://www.strava.com/legal/api
- **Changed since 26.11.2026 in the changelog:** `id_str` on activities and athletes (13.11.2026); `upload_id` in
  activity webhook events and a more restrictive visibility on create / update / upload (10.11.2026); four activity tags
  (02.11.2026); a "Hybrid Racing" sport type (the page dates it "December 7, 2026" but lists it between the September
  and June 2026 entries). Earlier in 2026, not in this file before: club endpoints removed and Explore Segments
  restricted (01.09.2026 — we call neither); set data in FIT uploads and a JSON upload for strength training
  (21.05.2026); six sport types (30.04.2026); `scope` in the token answer (23.04.2026); `device_name` in the activity
  summary (27.10.2025).
- **New, unused — webhooks** (https://developers.strava.com/docs/webhooks/): one subscription per app, created with the
  client id and secret; events for an activity created, updated (title, type, privacy) or deleted and for the athlete
  revoking access; the callback "must acknowledge the POST of each new event with a status code of 200 OK within two
  seconds", up to three attempts. An event is not signed — it carries `subscription_id` and `owner_id`, and
  `hub.verify_token` is sent only when the subscription is created — so it can only be a "something changed, go and
  read it" trigger. The getting-started page: "you need to implement webhooks to know when an athlete has deauthorized
  your API application".
- **New, unused — the token answer's `scope`, `sport_type`, the rate-limit headers:** Traps.
- **New, not for this app — Strava's own MCP** ("included with a Strava subscription"): the policy's only allowed way
  to use Strava data with an AI tool, and only for the subscriber's own use; §5.16 forbids an app from running such an
  interface itself.
- **Not verified:** the new host and whether paths or `/oauth/*` change; a bad refresh token's error body; the shapes
  of the `athlete` fields in the token answer; `average_heartrate` (in real answers, not in the published model);
  the owner's app tier and limits (shown only on strava.com/settings/api).

### 26.11.2026 — notifications (212)
A refused refresh (401) calls `notify_service_problem(user, 'strava')`; a stored refresh token (connect or a refresh that
worked) settles that notice. Rechecked the token and Fault docs.
