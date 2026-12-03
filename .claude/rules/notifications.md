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
- The morning push and Monday's digest are rows themselves (`morning_summary`, `weekly_digest`, `fixed: true`): recorded by `notify_delivery` as they are sent, one per day, archived by the next one or when opened; no channel to choose, so no pref row. Now sends one push per notice (owner, 03.12.2026: no combining — iOS groups them), each with its own tag.
- A new kind's default channel is what the owner got before it existed, so a change of path never changes what arrives.
- A new kind changes, in one PR: `NOTICE_KINDS` (label, hint, default, type group, tone) and the `<notification-text>` block (title, detail, route; copied verbatim into `push-send`), and in a migration the kind check, the shape, `notification_prefs`' check, `notification_default_channel` and, if it names a thing, `notification_subject` (`verify-db-notification-center` compares the registry with the newest lists).
- Read = archived: the Unread tab is `read_at` empty, the Archive tab is `read_at` set. Never a second state, and never a delete on a timer or behind the owner's back — a thing that goes away archives its notice.
- An address is fixed per kind (`noticeRoute`); the only row values it may carry are a typed day and the weekly report's uuid, checked again there. A picture is a TMDB poster path checked against its pattern in SQL and in `noticeFromRow`, on TMDB's fixed host — never a URL from a row.
- The bell's drop-down, `/notifications` and Shop → Needs a look render the one `NotificationList` (modes `dropdown`, `page`, `shop`); a mode hides a part, never copies it. Every row's swipe has the same action as a button (`useSwipeAction`: touch only, Reduce Motion respected).
- Web Push on iOS must show a notification and reaches only the installed app (`docs/iphone-web-integration.md`): every delivery path sends a visible notification.
