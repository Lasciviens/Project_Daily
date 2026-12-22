# iPhone integration — design rationale + iOS platform limits

> **What shipped:** the `phone-gateway` edge function (device secret) with 12 actions plus `ai-proxy`'s matching
> secret branch · 11 generated Apple Shortcuts (`scripts/iphone-shortcuts/`, Codex-owned) · the Scriptable food
> logger · 4 Scriptable widgets + the quick-log runner · a Web Push morning brief · Web Push supplement reminders
> (migration `160`, `features/supplements.md`: the server reminds, the tap opens the dose sheet — no buttons in an iOS
> web notification).
> **Setup + the action contract → `iphone-examples.md`** · food logger → `scriptable-food-logger.md` ·
> widgets → `scriptable-widgets.md` · push → `web-push-setup.md` · how the feature works → `features/iphone.md`.
> **This doc answers *why*, and it is the one home of the iOS platform limits** — other docs link here instead of
> repeating them.

## Auth model — the real friction is auth, not transport

Shipped: a **static, revocable device secret** validated by a `verify_jwt = off` edge function that acts as the single
user **server-side via the service role** — the same pattern as `hevy-sync` / `health-export-webhook`.

- **Deliberately avoid the on-device refresh-token dance:** Supabase refresh tokens are single-use/rotating, so a
  Shortcut and the PWA sharing a session can invalidate each other. `service_role` never touches the device.
- Shortcuts has **no secret store** — a token sits in plaintext and iCloud-syncs. That is exactly why the credential
  must be revocable in seconds rather than a JWT.
- **`verify_jwt` must be OFF for any edge function that authenticates with its own Bearer/custom secret** (the
  documented `hevy-sync` gotcha), or Supabase rejects the call before our code runs. `supabase/config.toml` holds
  that setting and the automatic deploy applies it.

## iOS platform limits (hard constraints — plan around them, don't re-litigate)

1. **No background execution at all.** PWAs get no Background Sync or Periodic Background Sync; Shortcuts has no
   daemon. An unattended run needs a trigger (time of day, location, NFC), and **iOS forces a visible banner on every
   auto-run automation**. Anything that must happen "while the app is closed" comes from the server and reaches the
   phone as a Web Push — that is why Web Push exists here.
2. **iOS Web Push:**
   - only in the **home-screen-installed PWA** (never a Safari tab), iOS 16.4 or later;
   - permission is granted by a direct tap in the app (here: the **Turn on notifications** row);
   - **every push must show a visible notification** — there is no silent data push. Since 22.12.2026 every push
     goes in the **Declarative Web Push** format, so from iOS 18.4 the phone shows it even when the app's background
     code can't run (the section below);
   - delivery is best-effort and may be minutes late;
   - **the app icon's badge** (the Badging API, iOS 16.4 or later) works for the installed app once notifications are
     allowed. With the app closed only a push can change it — there is no silent push — so the number is the unread
     count as of the last push or the last time the app was open (`docs/features/notifications.md` → Badge on the app
     icon; added 22.12.2026, not yet seen on the iPhone);
   - **one subscription per install** (migration `223`): the app keeps an install id in the browser and saves its
     subscription as that install's one row on every start (the browser may hand out a new address; the install's
     older ones go), so one device gets one push per send. **Only mobile devices get pushes** (owner, 09.12.2026: "Push
     only to mobile."; read as phones and tablets — the lead's reading): iPhone, iPad and every Android device; a Mac
     stays listed in Settings → Notifications → Devices without pushes, and its switch says "Pushes go to mobile
     devices only". The list shows each device and removes one with Undo (`docs/features/notifications.md` → Devices).

3. **Web Share Target is unsupported on iOS.** "Share a photo into the app to log it" would need a native Share
   Extension, i.e. a real App Store app. Don't plan around it.
4. **Scriptable widgets:**
   - a refresh budget of about **40–70 refreshes a day, at least 5 minutes apart**, and iOS decides the real cadence;
   - a **Small widget has only ONE tap target**;
   - a widget cannot run code in place — a tap opens a deep link, which is why the quick-log runner pattern exists
     (the tap opens a runner script that does the write). Script names are load-bearing: deep links resolve by name.

Two related limits that shape the integration:

- **Shortcuts' "Get Contents of URL" gives up after roughly 25 seconds.** That is why the AI actions start on a fast
  model, `brief` answers in one turn from context the server builds (no tools), and every AI call aborts at
  22 seconds with a clean error.
- **HealthKit cannot be read while the phone is locked**, so Health Auto Export's scheduled exports run when iOS
  lets them, not on the minute. Delivery gaps there are the platform, not a bug in either app.

## Declarative Web Push (checked 22.12.2026)

The owner asked on 22.12.2026: "Also do a check for api and integrations if there some sort of updates or New
features we can use add them and update the files". The check gave a list, and the owner picked this one from it (the
words are the lead's, the choice the owner's): "More reliable pushes — the new iOS 'Declarative Web Push' format: a
notification shows even when the app's background code can't start."

**What it is.** A normal web push is a sealed message that only the app's *service worker* (the small script the
browser keeps for the app and starts in the background) can turn into a notification. If that script can't start, or
the phone has removed it, nothing shows — and Safari may take the push permission away. A *declarative* push says in a
fixed, standard form what to show and which page to open, so the browser can show it by itself.

### What was read (all on 22.12.2026)

| Source | What it settles |
|---|---|
| WebKit's post "Meet Declarative Web Push" (27.03.2025), https://webkit.org/blog/16535/meet-declarative-web-push/ | the format's marker and example, that the service worker still gets the push, backwards compatibility, iOS 18.4 |
| W3C Push API, Working Draft of 21.11.2026, https://www.w3.org/TR/push-api/ — §3.3 "Declarative push message" (members, parser) and §10.3 "Receiving a Push Message" | the standard's member list, where `mutable` goes, what a browser does with each kind of message |
| WHATWG Notifications standard (updated 21.12.2026), §2.7 "Activating a notification" | a tap on a notification with a `navigate` address opens it and fires no `notificationclick` |
| WebKit's source, `main` and the release branches `safari-7621-branch` … `safari-7624-branch` on github.com/WebKit/WebKit: `NotificationJSONParser.cpp`, `ServiceWorkerThread.cpp`, `ServiceWorkerRegistration.cpp`, `WorkerNavigator.cpp`, `PushEvent.idl`, `webpushd/WebPushDaemon.mm` | what Safari really reads, release by release, and the two traps below |
| Apple's Safari release notes (18.4, 18.5, 26.0 – 26.6) | the versions, and which build number (and so which WebKit branch) each Safari is |
| Apple's "Sending web push notifications in web apps and browsers" | says nothing about the declarative format; the payload limit is 4 KB (`PayloadTooLarge`) |
| WebKit's explainer (github.com/WebKit/explainers, DeclarativeWebPush) | an older design (a `Content-Type: application/notification+json` header, `default_action_url`). **Not what shipped** — the shipped format has no content type |

### The format

```json
{
  "web_push": 8030,
  "notification": {
    "title": "🔔 Trakt needs you to sign in again",
    "body": "Connect it again in Settings → Subscriptions",
    "navigate": "https://lasciviens.github.io/Project_Daily/#/settings?tab=subscriptions&notice=<id>",
    "tag": "notice:<id>",
    "data": { "url": "#/settings?tab=subscriptions&notice=<id>", "unread": 3 },
    "mutable": true
  },
  "mutable": true
}
```

- **The marker is `"web_push": 8030`** (a number, after RFC 8030) at the top of the JSON. There is no content type
  and no header: the browser tries to read every push this way, and a message without the marker is an ordinary push.
- **`notification`** (required) is an object. **`title`** (required; WebKit also refuses an empty one) and **`body`**
  are text. **`navigate`** (required) is the address a tap opens; WebKit reads it as a whole address (`URL { … }` with
  no base — a relative `#/home` fails), the standard would also take a relative one. **`tag`** is text. **`data`** is
  any JSON; it reaches the service worker as `notification.data`. The standard also lists `dir`, `lang`, `image`,
  `icon`, `badge`, `timestamp`, `renotify`, `silent`, `requireInteraction` and `actions` (each action needs its own
  `navigate`); WebKit reads only `dir`, `lang`, `body`, `tag`, `icon`, `silent` and `data`, and ignores the rest.
- **`mutable`** (true or false; false when left out) decides whether the service worker gets the push too. The
  standard has it **at the top**. Safari 18.4 – 26.1 (WebKit branches 621 and 622) read it only **inside
  `notification`**; Safari 26.2 on (623, 624) read the top, else the inside one. So it is sent in both places.
- **`app_badge`** is WebKit's own member (not in the standard): the number for the app's icon, a number or digits as
  text, 0 clears. Safari 18.4 – 18.6 read it inside `notification` (as WebKit's post shows it); Safari 26.0 on read it
  at the top. **This app never sends it** (below).
- A member of the wrong type (a `tag` that is not text, a `mutable` that is not true/false) makes WebKit refuse the
  whole message as declarative; it is then an ordinary push.

### Who supports it

- **iPhone and iPad: from iOS / iPadOS 18.4**, for the app on the Home Screen (Safari 18.4's release notes: "Added
  support for Declarative Web Push."; WebKit: "Declarative Web Push is now available on iOS and iPadOS 18.4 for web
  apps added to the Home Screen."). **Mac: Safari 18.5** ("Added support for Declarative Web Push on macOS.") — not
  used here, pushes go to mobile devices only.
- **No other browser yet**, as far as the sources say: the standard has it, WebKit's post says "we hope it ends up
  widely available soon". Whether Chrome or Firefox ship it was not checked — nothing here depends on it.

### What a browser that doesn't know the format does

Nothing special: the message is ordinary JSON to it. It starts the service worker and hands it the data, as always
(WebKit: "If it arrives to an older browser, it's handled imperatively by JavaScript as it always had been."). That
covers Android and an iPhone on iOS 16.4 – 18.3. The worker reads the `notification` member and shows it.

### Does the service worker still run?

- **`mutable` false (or left out):** no. The browser shows the notification itself and the worker never hears of the
  push — so nothing of ours could set the icon's badge.
- **`mutable` true, a worker installed:** yes. It gets a `push` event with **no `event.data`** and the notification the
  browser is about to show as **`event.notification`** (title, body, tag, `navigate`, `data`). If the worker shows
  nothing, or fails, or takes too long, the browser shows that notification as it came. If the worker calls
  `showNotification`, that one replaces it. There is no penalty either way (WebKit's post: "Unlike with original Web
  Push, there is no penalty for service workers failing to display a notification"; its push daemon: "Declarative push
  messages can never result in a silent push timeout").
- **`mutable` true, no worker** (removed by the phone, or not there yet): the browser shows the notification itself.
- **A tap** on a notification the browser showed opens `navigate` directly; `notificationclick` is not fired — so on
  iOS 18.4 and later the tap is no longer handled by the app's own code (**an open point**, below).

Two traps, each read in WebKit's source and each the same in every branch from 621 to 624:

1. While it handles a declarative push, **`showNotification` without a valid `navigate` is refused** (a TypeError:
   "…did not include NotificationOptions that specify a valid defaultAction url"). The replacement also loses its
   `data`.
2. In that same event, **`navigator.setAppBadge` / `clearAppBadge` take the number but their promise never ends**
   (`WorkerNavigator::setAppBadge` returns without answering it). A worker that waits for it never finishes.

### What this app sends, and why (22.12.2026)

**One message for every device** — not one per kind of device. `push-send` builds it in one place (`pushPayload`,
called by the one `sendTo` every push leaves through): the declarative part above, **plus the fields it always sent
at the top** (`title`, `body`, `url`, `tag`, `renotify`, `unread`). Both the standard's parser and WebKit's read only
the members they know, so the extra fields harm nothing. Why one message: `push_subscriptions` knows a device is
mobile but not its iOS version, and the sources say one message works for all — so there is nothing to choose.

| Receiver | What happens |
|---|---|
| iPhone, iOS 18.4 on, worker running | The worker gets `event.notification`. It shows nothing of its own, closes the shown notifications with the same tag, and sets the icon's badge under the sign-in mark. The browser then shows the push's notification. **A tap is opened by iOS** from `navigate`, not by the worker (the open point below). |
| iPhone, iOS 18.4 on, worker gone, failing or slow | The browser shows the push's notification by itself — **the gain**. The badge is not touched until the next push the worker handles, or the app is opened. |
| iPhone, iOS 16.4 – 18.3 · Android | The worker gets the data, reads `notification`, shows it and sets the badge — as before. |
| Any device still holding the worker from before this change | Without the format (Android, older iOS) it reads the fields at the top, as before. On iOS 18.4 on it gets no data, tries to show a blank notification without `navigate`, is refused (trap 1), and the browser shows the push's own notification — the right one (as WebKit's source reads; not seen on a phone). Only the badge waits until that worker is replaced, which happens when the app is opened. The edge function deploys before the website, so every device is in this row for a while after the merge. |

- **`mutable: true`** in both places, so the worker still runs where it can. Why: the badge. It is the only job left
  for the worker on iOS 18.4 on.
- **The worker shows nothing when the browser hands it a notification** (a builder's decision): the browser's own is
  already exactly what the server said, and a replacement would only add trap 1 and lose `data`.
- **The worker doesn't wait for the badge there** (trap 2); everywhere else it waits as before.
- **`navigate`** is the app's fixed address (`APP_URL` in `push-send`: `https://lasciviens.github.io/Project_Daily/`)
  plus the push's own route — never a row's, a subscription's or a request's value. `data.url` keeps the bare route
  for the worker. A route must be `#/…` in the characters the app's routes use — letters, digits, `/ ? & = . _ ~ + -`
  and whole percent-escapes (a dose's time is `08%3A00`), with no `//`, no `..` and no colon (`PUSH_ROUTE`; the
  worker has the same pattern; guardian, 22.12.2026). A push with a route of another shape goes in the old shape only,
  **to Home** — the value that failed is never sent on; a push with no title goes in the old shape too.
- **The message is made of the push's named fields only** (title, body, route, tag, renotify, count; guardian,
  22.12.2026): `pushPayload` copies nothing else from what it is given, so a payload that itself carried
  `notification`, `web_push`, `mutable` or `app_badge` could not replace the checked ones or slip a badge through. No
  caller does today; the guarantee is the function's, not its callers'.
- **Size:** Apple takes 4 KB. A push bigger than 3800 bytes in both shapes goes in the old shape alone, as it did
  before (in practice only a dose reminder that lists dozens of doses).
- **Nothing is added to what a push says**: the same title, body, route, tag and count, plus the app's public address.
- **`renotify`** goes in `notification` for a dose reminder (the standard has it; WebKit ignores it, as it always did
  for the worker's own `showNotification`).
- **No `icon`:** the iPhone shows the app's icon; a browser that shows the notification itself elsewhere would use its
  default (a builder's decision — one more address in every push for nothing on the phone).

**The badge rule, and why `app_badge` is never sent.** The rule (`docs/features/notifications.md` → Badge on the app
icon): a number only on a device with notifications on, and never after sign-out — sign-out keeps the browser's push
subscription, so the worker sets a number only while the signed-in app's mark (`lasci-app-badge`) is on the device.
`app_badge` would let iOS put the number on the icon with none of that code running: a push that reaches a signed-out
phone would show a count. The server can't rule that out (it sends to devices whose login still exists, and an older
subscription row with no login counts as live for 60 days), so the member is left out for good and the worker keeps
the job. The cost: when the worker can't run, the push still shows but the number waits. `verify-push-format` and
`verify-app-badge` check that no push carries the member, anywhere.

### Open point: a tap on iOS 18.4 and later is opened by iOS, not by the app (until the owner has tried it)

**"Nothing visible changes" is not proven for the tap.** Before this change every tap came to the app's service
worker (`notificationclick`), which brought the open app forward and moved **that window** to the push's page — what
was on screen in the app stayed loaded. With a declarative push on iOS 18.4 and later, iOS opens the `navigate`
address itself and the worker is not asked. Two things can happen, and the sources don't say which:

- iOS moves the open app to the address. It differs from the open app's address only after the `#` (the app starts
  at `…/Project_Daily/` and keeps its page after `#/`), and a change after the `#` alone doesn't load a page again —
  so this would feel as before.
- iOS loads the address fresh. The app then **starts again** on the right page: the right place, but whatever was on
  screen and not saved (a half-typed field, an open popup, a scroll position) is gone.

What the sources say: the Notifications standard lets the browser choose ("Navigate an existing top-level
traversable … to navigationURL" or "Create a fresh top-level traversable", §2.7). WebKit's open source only hands the
address to the app that hosts the page (`navigateToNotificationActionURL`); what the iPhone's Home Screen app shell
does with it is not in the open source. **So only the phone can tell** — the check is a row in
`docs/deploy-checklist.md`.

**If it does start the app again, what the sources allow:**

- **Keeping the format and getting the old tap back is not possible.** `navigate` is required: without it both the
  standard's parser and WebKit's treat the message as an ordinary push. `mutable` doesn't change who opens the tap —
  it only decides whether the worker hears of the push — and these pushes are `mutable` already. A notification the
  worker shows in place of the phone's must carry `navigate` too (WebKit refuses it otherwise, trap 1), and any
  notification with a `navigate` skips `notificationclick`.
- **The fallback is to send the old shape again**: `pushPayload` returns the push without `web_push` (one line in
  `push-send`; the worker still reads it). Every tap is then the worker's own again, as before 22.12.2026 — and the
  gain is given up: a push shows only when the worker can start.
- **Or keep the format and accept the fresh start** on a tap while the app is open, for the more reliable push. The
  owner's choice once the phone has shown what happens.

### Not settled by the sources, and what was chosen

- **How iOS opens `navigate` in the installed app**: the open point above. Chosen: the same address the worker's own
  tap opens, differing from the open app's only after the `#`, so both ways land on one page and a move inside the
  open app is possible. **Must be seen on the phone.**
- **Whether a same-tag declarative push replaces the last on the iPhone**: unconfirmed before, unconfirmed now.
- **Whether iOS shows a number set by the worker during a declarative push**: the source records it and passes it on
  with the notification; not seen on a device.
- **Nothing here was run on a phone.** The checks run the real `push-send` and the real worker on stand-ins, against
  the standard's parser and WebKit's, re-written from the sources above (`scripts/verify-push-format.cjs`).

## Do NOT

Wire the official Supabase Claude/ChatGPT connector for user data — it is a project-management tool (runs SQL /
deploys) that bypasses per-user RLS.

## Evaluated and rejected

| Option | Why not |
|---|---|
| **ntfy** | Free ~250/day with actionable `http` buttons, but on-device header passing was never device-verified |
| **Bark** | One-way; the only interaction is a click-through URL |
| **Pushcut** | Dynamic content and the Automation Server are paid |
| **ChatGPT custom-GPT Action** / **Claude remote-MCP connector** | Need a paid subscription and put a third party in the request path; Supabase OAuth 2.1 is in beta and MCP needs a hosted OAuth redirect |
| **Native App Intents app** | ~$99/yr and you must build, sign and ship a binary |
| **No-code API-widget apps** | Read-only, no token refresh |

## Research-posture caveat

Primary Apple / WebKit / Supabase / OpenAI / Anthropic docs 403'd the fetchers during discovery, so post-cutoff
specifics (the exact Supabase max JWT expiry, iOS 26 Siri, OAuth 2.1 GA) were never verified — confirm on-device or
in-dashboard before any of them drives a decision. **Web Push is no longer one of them (22.12.2026):** Apple's own
page was readable that day
(https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)
and confirms the three facts this app relies on. On the iPhone, web push is for the installed app only, from iOS
16.4: "Add web push to Home Screen web apps in iOS 16.4 or later and Webpages in Safari 16 for macOS 13 or later."
And every push must show a notification: "Safari doesn't support invisible push notifications. Present push
notifications to the user immediately after your service worker receives them. If you don't, Safari revokes the
push notification permission for your site."

## Decision log

- **22.12.2026 — pushes in the Declarative Web Push format** (the owner picked it from the integrations check's list;
  section above). One message for every device, `mutable: true`, and never `app_badge` — the badge stays the service
  worker's, under the sign-in mark (a builder's decisions, for the security rule: "Security > Feature!", owner,
  30.10.2026).

- **22.07.2026 — the pasted-JWT spike was deliberately SKIPPED** ("it should be permanent, full setup") and the
  durable device-secret gateway was built directly: one endpoint, one revocable `x-phone-secret`, flat `{action}`
  bodies, never expiring. Web Push was **deferred at that moment** and added later (23.07.2026, migration `068` +
  `push-send`).
- **The 12th action**, `import_body_composition` (migration `085`), takes the numbers an on-device OCR Shortcut reads
  from a smart-scale report photo; it is validated and stored server-side, never by the AI.
- **09.12.2026 — push only to mobile** (owner: "Push only to mobile."). The owner's screenshot showed three identical
  pushes arriving together; the likely cause (not confirmed on the live data) is several live subscription rows of one
  phone. Migration `223` keeps one row per install, sends to mobile devices only (phones and tablets — the lead's
  reading) and closes the push table to the browser (owner: "Yes, remove it (Recommended)"). A list of the devices in
  Settings → Notifications, with Remove, was the lead's proposal, which the owner accepted on 09.12.2026: "Yes
  (Recommended)".
