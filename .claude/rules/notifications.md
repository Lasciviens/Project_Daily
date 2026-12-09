---
paths:
  - "src/features/notifications/**"
  - "supabase/functions/push-send/**"
  - "supabase/claude-src/main.ts"
  - "supabase/claude-src/batch.ts"
  - "supabase/claude-src/learn-save.ts"
  - "public/push-sw.js"
  - "scripts/verify-notifications.cjs"
  - "scripts/verify-db-notification*.mjs"
---
# Notifications rules

Background: `docs/features/notifications.md` (the push inventory, the kinds, the center, delivery, security).

- **Every push is a notification row first** (owner, 03.12.2026: "Every thing goes through notfications in the app and then settings decide what to be on the morning push, weekly report or immediate push. Still, everything lives on notification!"). A new push is a new kind: its row is written by the database (a producer taking codes and ids, service role only), and its channel — In app, Now, Morning, Weekly — decides whether and when `push-send` delivers it. Why: the owner always sees past notifications, and Settings decides every push. The morning push and Monday's digest are deliveries of rows; the morning push's summary lines are today's state, not announcements.
- Only `push-send` signs a Web Push, and it takes no title, body or address from any caller: its triggers are `morning`, `supplements` and `notifications`, the cron secret only. Another function tells the owner by writing a notice and then asking `push-send` for `{ trigger: 'notifications' }` (`claude`'s `tellOwner`). `verify-notifications` checks all of this.
- The morning push and Monday's digest are rows themselves (`morning_summary`, `weekly_digest`, `fixed: true`): recorded by `notify_delivery` as they are sent — one per day, written read, with what they said in `notification_deliveries` (server-written, shown as plain text, never a link); no channel to choose, so no pref row. Why: the owner reads every past push. The morning push's own lines are the owner's switches (`notification_morning_lines`).
- Delivery is unchanged by default: several Now notices in a run are one push (212), and the supplement reminder lists its doses in one push (160).
- **Only a single notice's push reads its notice** (owner, 09.12.2026: "when I open the notification centre it does not show unseen ones.. Some how they disappears."): its address carries `notice=<id>` (`withNoticeId`), and tapping it marks that one read and acted, as opening its row does (`useActOnNotice`). A combined push, the morning push and the digest carry no ids; `useNoticeLanding` only strips an old `notices=` list. This replaces 217's "opening a push reads every notice it delivered". Why: a tap on "🔔 3 notifications" archived notices the owner never saw.
- **Every push has its own tag** (`notice:<id>`, `notices:<first id>`, `dose:<schedule>:<day>:<HH:MM>`, `morning:<day>`, `digest:<day>`), never a shared one. Why: a newer push with the same tag replaces an unseen older one on the lock screen.
- `push-send` fails closed and says why: no push when `push_live_subscriptions` can't be read (never "every stored row"); a refused push is logged with its status code only, never the endpoint or keys. The morning push is one per Oslo day: `notify_delivery`'s null (the day's record exists) means no second push. The digest is recorded only once a device took it; one no device took goes again with the next morning run.
- The badge counts only the kinds this build knows (`fetchUnreadCount`), the center's lists refresh when the count changes (`useFeedFollowsUnread`), and a page keeps its own cursor so a row taken out never hides More. Why: a badge with no rows behind it.
- Every text a browser or a person wrote passes `noticePlain` before it reaches the lock screen or a delivery record.
- A new kind's default channel is what the owner got before it existed, so a change of path never changes what arrives.
- A new kind changes, in one PR: `NOTICE_KINDS` (label, hint, default, type group, tone) and the `<notification-text>` block (title, detail, route; copied verbatim into `push-send`), and in a migration the kind check, the shape, `notification_prefs`' check, `notification_default_channel` and, if it names a thing, `notification_subject` (`verify-db-notification-center` compares the registry with the newest lists).
- Read = archived: the Unread tab is `read_at` empty, the Archive tab is `read_at` set. Never a second state, and never a delete on a timer or behind the owner's back — a thing that goes away archives its notice.
- An address is fixed per kind (`noticeRoute`); the only row values it may carry are a typed day, the weekly report's uuid, a title's TMDB id and type (218: `/media?tmdb=<id>&type=<movie|tv>`) and a repeating iPhone event's uuid (221: `/settings?tab=subscriptions&series=<uuid>`), checked again there.
- A kind's name or extra from a server-only table (221: the iPhone calendar import's) is read through a SECURITY DEFINER reader that answers only for the caller's own rows (or the service role's call), never an href, uid or etag. Why: the feed runs with the browser's rights, which those tables refuse. A picture is a TMDB poster path checked against its pattern in SQL and in `noticeFromRow`, on TMDB's fixed host — never a URL from a row.
- The bell's drop-down, `/notifications` and Shop → Needs a look render the one `NotificationList` (modes `dropdown`, `page`, `shop`); a mode hides a part, never copies it. Every row's swipe has the same action as a button (`useSwipeAction`: touch only, Reduce Motion respected; a cancelled touch springs back and never acts).
- **Missed doses collapse** (owner, 09.12.2026: "Collapse them to one. And allow to uncollapse. Than arhvive next day"): two or more unread `supplement_due` notices are one row in every mode (`collapseDoses`, a view rule — the feed read is unchanged), which opens into the single rows with their own actions; its Archive and swipe archive them all, with Undo. The next-day archive is the database's (223).
- Web Push on iOS must show a notification and reaches only the installed app (`docs/iphone-web-integration.md`): every delivery path sends a visible notification.
- **Push only to mobile** (owner, 09.12.2026: "Push only to mobile."): `push_live_subscriptions` (223) returns phone rows only (`device_kind`, the trigger's reading of the user agent; no writer sets it), never a row removed from Settings' devices list. One row per install: the browser saves only through `push_subscription_save` (its install id, `src/shared/push/pushApi.ts`) and reads devices only through `push_devices` — never an address, key or user agent. Why: three rows of one iPhone sent every push three times.
- A repeat dose reminder re-opens its notice while the dose is open; the nightly job archives a past day's unread dose notices (223), never one still waiting for its Morning or Weekly push.
