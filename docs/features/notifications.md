# Notifications (Phase 3 B1–B3, 26.11.2026; the notification center, 03.12.2026; by type, 21.12.2026)

> Owner, 03.12.2026: "Every single push, notification, alert every single one of them has to go through notifications on
> the app. So we are changing how our push, notififcation works. Every thing goes through notfications in the app and then
> settings decide what to be on the morning push, weekly report or immediate push. Still, everything lives on
> notification! So I would always see my past notifications. 2 tabs; 1 is unreaded, one is archive. Make it look like a
> professional app notification center!!"

Step 1 of that plan (approved by the owner) is migration `217`: every push is a notification row first, read = archived,
and the center below. Steps 2–4 (TV and film alerts, a bookmark) are migration `218`: five new kinds in the same
registry (`docs/features/media-alerts.md`). The iPhone calendar import (07.12.2026) adds three more in migration `221`:
a new repeating iPhone event asks for Accept or Decline, held deletes, and what the import let go (below).

The owner asked for one place where the app tells him what needs a look, and for the choice of how each kind reaches
him ("Notifications B1–B3", one PR, 26.11.2026; the plan's owner decisions of 25.11.2026). Migration `212`; the
table itself is `211`'s. Migration `214` (27.11.2026) added PlayStation's refused sign-in and the feed's kinds for Shop.
Migration `223` (09.12.2026, the full check of the center) keeps one push subscription per install, pushes only to
mobile devices, lists the devices in Settings, closes the push table to the browser, re-opens a dose notice when a
repeat reminder really went out as a push and archives a missed dose's notice the next morning (**Devices** and **Dose
notices** below).
Migration `248` (24.12.2026) adds one kind: a connection that has quietly stopped (**A connection that stopped** below).

## The push inventory (03.12.2026: before → after)

Every place that sent a push or a user-facing alert before 217, and what it is now. Each push the owner got by default
still comes by default (a new kind's default channel is today's behaviour); each now also stays in the center.

| What | Before (file) | After |
|---|---|---|
| The morning push (07:00 UTC, `lascis-morning-push`, 068) | `push-send` `buildMorning`: tasks, next training, a wish period starting today, supplements not taken, and the Morning notices as one line | A delivery of rows that is **itself a row**: kind `morning_summary`, one per Oslo day, written read (the owner saw the push) as it is sent (`notify_delivery`), with what it said kept in `notification_deliveries`. Its summary lines are today's state, each switchable (Settings → Notifications → Morning push, all on by default); the Morning notices are its "🔔" line; the wish line is a row (`wish_period_start`, one per period); the title is English ("🌅 Good morning") |
| Monday's digest (08:00 Oslo, `lascis-notifications-weekly`, 212) | `push-send`: the Weekly notices as one push | Still one push, **itself a row**: kind `weekly_digest`, written read once a device took it (09.12.2026: one no device took is not the week's — Tuesday's morning run sends it again), with its words and the ids of the notices it carried kept |
| Release reminders (122) | `push-send` `sendReleaseReminders`, one push per title at the morning run, `sent_offsets` marked after a push | Kind `release_reminder` (default **Now**): the morning run first calls `notifications_release_due` (the same rule, in SQL), then sends the Now notices at once — same time as before |
| A wish period starting (069) | a line of the morning push per period ("❄️ This winter starts today — 3 things on your list"), worked out in `push-send` | Kind `wish_period_start` (default **Morning**), written by the nightly job (05:40 UTC), **one per period** with its name and count, as the line was |
| Supplement reminders (160, every 15 minutes) | `push-send` `sendSupplementReminders`, its own push (💊, renotify, dose link) | Kind `supplement_due` (default **Now**): each claimed dose calls `notify_supplement_due`; Now keeps the reminder's own push (words, link, renotify) and stamps the row pushed; taking or skipping the dose archives it |
| The weekly report's push (196) | `claude` `batch.ts` `pushPending` → `push-send` with free `{ title, body, url }` | Kinds `weekly_report_ready` / `weekly_report_failed` (default **Now**): `claude` calls `notify_weekly_report(report)` inside its 07:00–22:00 window, then asks `push-send` `{ trigger: 'notifications' }` to deliver at once |
| A learning rollback (204) | `claude` `learn-save.ts` → `push-send` with free text | Kind `ai_rolled_back` (default **Now**) through `notify_ai_rolled_back(job)`, then the same nudge |
| Sign-ins, the Claude key, Shop, followed films (212/214) | rows already | unchanged |
| A browser-sent push (`push-send` with a user's token and `{ title, body }`) | possible, unused by the app | **removed**: `push-send` takes no title, body or address from anyone; it only delivers rows (cron secret only) |

Not a push: toasts (an action's own result), the RP6 widgets and the iPhone Shortcuts' answers (asked for, shown at once).

## What the owner sees

- **The notification center** (217) — the bell's drop-down and `/notifications`, one component:
  - **Unread | Archive** tabs (Unread shows its count, of the type the filter shows). Read = archived: opening a notice, its Archive button, a swipe,
    Read all, or the thing being dealt with elsewhere (a fresh sign-in, a taken or skipped dose, a film marked seen)
    moves it to the Archive. **Unread** (a row's button in the Archive, or Undo) brings it back.
  - Grouped by day — **Today**, **Yesterday**, then `DD.MM.YYYY` — newest first, each row with its time (`HH:MM`).
    A title takes up to two lines; the detail one. On the page each type's list is grouped by day under its heading
    (below); the drop-down is one list of every type, grouped by day.
  - **By type on the page** (owner, 21.12.2026: "I need you to categorize my notifications and create a notification
    center under settings"; the lead answered that the center, its types and their settings already existed, and the
    owner chose "Center grouped + in Settings (Recommended)": "The center lists notices grouped under category headings
    (Films & TV, Supplements, Sign-ins…) with counts, and Settings gets a "Notification center" entry that opens it. Its
    settings per category sit on the same screen. The bell still opens it too."). `/notifications` lists each type that
    has notices in the open tab — Unread and Archive alike — under its own heading, in the type list's order (Connections,
    Calendar, AI, Films & TV, Supplements, Shop, Wishes, Summaries; `NOTICE_GROUPS`). A heading has:
    - a chevron and the type's name, which **collapse** the type (its rows hide; the count stays) and expand it again. Which types are collapsed
      is remembered on this device for both tabs (`useCollapsedNoticeGroups`, `lasci.notifications.collapsed`, only the type
      codes this build knows read back, cleared at sign-out) — a lead decision; a new type starts open;
    - its **count** — the type's unread notices in Unread, its archived ones in Archive (`fetchNoticeGroupCounts`: one
      count per type, side by side, of the kinds this build knows, under `qk.notifications.groupCounts(tab)`, read again
      with the lists — when the bell's count changes and when the app comes back to the front);
    - **⚙** (its tip "Films & TV settings: where each of its notifications goes"): a sheet with that type's kinds and
      where each one goes — **the same rows** Settings → Notifications lists (`NoticeGroupChannels`, one component;
      Summaries' sheet adds the morning push's own lines, the morning summary's only choice). The sheet loads apart
      (`NoticeGroupSettingsSheet`, preloaded when the page is idle).

    Each open type reads its own list, **10 at a time** with its own **More** (`GROUP_PAGE_SIZE`; a collapsed type reads
    nothing). The open types' first pages are read together and the list shows once each has answered
    (`useNoticeFeedsAnswered`; a lead decision, 21.12.2026): one type's rows landing never pushes the next type down
    (THEME §5); after that, a type opened by hand loads under its own heading. The missed doses stay one row inside
    **Supplements** (below). The **Type** filter shows the one type it picks, always open, 30 at a time, more as its end
    scrolls into view (as the whole list did before). An empty tab, or a picked type with none, says so as before.
  - **The drop-down stays one flat, newest-first list** (a lead decision, 21.12.2026: the bell stays quick; whether it
    should group by type too is an open question for the owner). A row's type is in its tooltip and accessible name, so
    the detail line keeps its full width.
  - Each kind has its icon and tone (a failure danger, an end or a reminder warn, a ready report success, film news
    upcoming, a wish highlight, a Shop check info; `NOTICE_KINDS[].tone`). A film or show shows its TMDB poster in the
    icon's place (hidden if it fails to load), so every row's text starts at the same line. A dose shows its time and
    amount ("Kreatin not taken yet · 08:00 · 5 g · dose of 03.12.2026").
  - A **morning summary** or a **weekly digest** shows its push's first line as its detail, and opens on what its push
    said (its title and lines, plain text, from `notification_deliveries`), under the row; a morning summary also has
    **Home** (today as it is now), a digest lists the notices it carried (read-only rows that open the usual way). A
    wish period's row has no second line (its title says it all).
  - **Swipe left** on touch to archive (in the Archive: back to Unread); past a third of the row it is armed and turns
    green; the row slides out, at once with Reduce Motion. Every row also has the same action as a button. Only
    letting go acts: a touch the browser cancels (it took the gesture over: a scroll, a system swipe) springs back
    (09.12.2026; before, a cancel counted as letting go).
  - **Missed doses are one row** (owner, 09.12.2026: "Collapse them to one. And allow to uncollapse. Than arhvive next
    day"): two or more unread `supplement_due` notices show as one row at the newest loaded one's place — "10 doses not
    taken yet · Creatine 08:00 · Omega-3 07:00 +1", a chevron and its time (the chevron before the time, so every
    row's time stands in one column — review, 14.12.2026). The title counts **every** unread dose, not
    only the loaded rows (its own count, `fetchUnreadCount(['supplement_due'])` under `qk.notifications.unreadKind`;
    the kind, not the Supplements type, which holds two kinds); the second line names each supplement once, newest
    first, with its newest dose's time — two, then how many more. Tapping it opens the loaded dose rows under it, each
    with its own swipe — and its own Archive button only with a mouse: on a touch screen the group's Archive shows
    beside them, so the inner rows show no stack of identical icons (review, 14.12.2026); a dose row opens the day's due doses (`/recipes?dose=due&day=<day>`, its route);
    when fewer are loaded than the count, "+N more" loads the next page (as the list's More does). Its own Archive and
    swipe (armed, it says "Archive all") archive **every** unread dose, loaded or not, through Read all of the kind
    (`useMarkAllNoticesRead(['supplement_due'])`, which answers the ids it archived): "10 archived · Undo", and Undo
    brings back exactly those. One unread dose stays a normal row (unless the count says more wait); a read dose (the
    Archive tab) is never collapsed. Every mode does this (`collapseDoses` in `noticeCollapse.ts`, a view rule: the feed
    read is unchanged). Past days' dose notices go to Archive the next morning, after the morning push (`notifications_tidy`, 223).
  - **Read all** (with "N archived · Undo") — of the type the filter shows, or all; on the Archive tab it keeps its place
    but is hidden.
  - **Type** filter (the shared field list, `FieldSelect`): Connections, Calendar, AI, Films & TV, Supplements, Shop, Wishes, Summaries.
  - **A new repeating iPhone event asks on its row** (221; owner, 07.12.2026: "If app detects a new repeating thing it
    should ask me first. comes to notifications. I accept or decline."): an unread `icloud_series_new` row about one
    series has **Accept** and **Decline** on a line of their own under its text (tooltips "Accept · bring this
    repeating event into the app" / "Decline · never ask about it again"). A repeat the app can't follow yet ("The app
    can’t follow this repeat yet") offers only Decline. Both go through the one hook `useSeriesAnswer`
    (`src/features/calendar/imports/`), which the series sheet and Settings use too; the server archives the notice (as
    acted on) once the series is answered, wherever it was answered. Tapping the row opens the series sheet
    (`/settings?tab=calendar&series=<uuid>`; Settings opens an older push's `tab=subscriptions&series=` there too,
    since the iPhone calendars moved to Settings → Calendar on 11.12.2026, and an older `tab=subscriptions&notice=<id>`
    of the three import kinds, read by id — `movedNoticeTab`). iOS Web Push has no action buttons, so a push
    opens the sheet.
    A calendar's grouped notice (its first import, or past 10 series a day: "8 repeating events on Home wait for your
    answer · Accept or decline each one") has **Answer here** under its text: it reads that calendar's waiting series
    (the Settings card's `importList`, only when opened — it reads the iCloud home) and lists at most 10, each with the
    same Accept / Decline; an answered one leaves the list at once; the rest are "+N more in Settings" (it opens Settings → Calendar)
    (owner-critic #4, 07.12.2026). Each listed repeat is one line at every width (design pass, 08.12.2026): its name and
    repeat on the left, lined up with the notice's title, and Accept · Decline as words without icons on the right, so
    Decline sits in one column (a repeat the app can't follow has Decline alone, in the same place).
  - Empty states ("You’re all caught up"; "No … notifications in the archive"); **More** for older ones (8 at a time in
    the drop-down, 30 on the page, which also loads more as its end scrolls into view; pages follow `created_at` and the
    id together, so notices made in the same instant are never skipped).
  - **Tapping a single notice's push reads that notice** (a lead decision, 09.12.2026; why — the owner's report: "when I
    open the notification centre it does not show unseen ones.. Some how they disappears."): its address carries
    `notice=<id>`; the shell (`useNoticeLanding`) checks it as a uuid, marks it read and acted on — as opening its row
    does (`useActOnNotice`), so a kind that waits for an answer or a fix is only marked acted on (below) — and takes it
    out of the address. A combined push ("🔔 3 notifications"), the morning push and the digest carry **no ids**: they open the
    center or Home, and every notice they named stays unread until the owner opens or archives it. An older push still
    on a lock screen with `notices=<id>,…` reads nothing (the list is only taken out of the address). This replaces
    217's rule that opening any push read every notice it delivered (owner-critic C6), which archived notices the owner
    never saw. A dose reminder carries none: taking or skipping the dose archives it. A push that lands **in the center
    itself** (`/notifications?notice=<id>`: a film or TV notice, 21.12.2026) does what tapping its row there does: the
    shell hands the id to the center (`useNoticeFocus`, in memory only), and the center opens that row (below, "A film
    or TV notice's panel").
  - Archiving, Unread, Read all and their Undo show on the tap (25.12.2026, THEME §7 "Everyday taps";
    `useNoticeMoves.ts`): the rows leave their tab's cached lists and stand in the other's by time, and the bell, the
    tab, the type headings and the missed doses count it at once; a write that fails puts all of it back and says why. The
    row's gap closes behind it (`RowList`) — a swiped row, which slid out itself, only closes its gap — and a type or day
    whose last notice goes leaves with its heading. Each page keeps where the next one starts (`fetchNoticePage`'s `next`, from
    the rows the database answered), so a row taken out — or one of a kind this build can't show — never takes **More**
    away. The answers the app showed are kept on the device across updates (`src/shared/query/persist.ts`), so the
    list's key carries its page shape (`v2` in `qk.notifications.feed`, still under `qk.notifications.feeds()`) and its
    pages are read defensively (`feedRows`): an older build's kept copy (`Notice[][]`) is never read as the new shape and
    never crashes the list.
  - Back with the drop-down open closes it and leaves the page as it is (`useHistoryDismiss`, 29.12.2026).
  - The drop-down's list is its own download (`lazyPart`, preloaded when the app is idle): the shell carries only the bell.
- **The bell** sits next to the avatar in the top bar and in the phone header (`NotificationBell`). A red count shows
  the unread notifications (99+ above 99) of the kinds this build can show — a kind a newer database knows is never
  counted, so the badge never promises a row the list leaves out; it is read again every 5 minutes and when the app
  comes back to the front. When the count changes, every cached list of the center refreshes (`useFeedFollowsUnread`:
  the shown one at once, the others when next shown), so the drop-down never opens on an older list than the badge —
  not for the owner's own tap, counted before it is stored: its write refreshes them once it has landed.
  The app's icon on the home screen says the same number (22.12.2026, **Badge on the app icon** below).
  Tapping it opens a drop-down (Headless UI Popover) with the center: a first line with **See all** and a ⚙ link to
  Settings → Notifications, then the tabs, the type filter and **Read all**, so they show however short the screen is;
  its rows are one list, newest first, each naming its type (above).
  The drop-down is at most the screen's height less the phone's bars and scrolls inside (the phone held sideways). In the top bar the bell is bordered like Ask AI and Requests; in the phone
  header it is a plain icon button like its neighbours.
- **/notifications** (`NotificationsPage`, in `navigation.ts` and `pages.ts`; no nav row of its own) is the center in a
  card, with ⚙ beside Read all and the notices by type (above). Every way in: the bell's **See all**, Settings →
  Notifications' **Notification center** (21.12.2026), a push that carries several notices ("🔔 3 notifications") and
  Monday's digest row, and ⌘K ("notification center"). The More sheet has no line for it (only the push switch); the
  phone header's bell is always there.
- The drop-down, the page and Shop's **Needs a look** are **one component**, `NotificationList`, with the modes
  `dropdown`, `page` and `shop` (owner, 12.11.2026: "same job, one component"; 27.11.2026: Needs a look should "show the
  same notices list as the bell, instead of its own" — "yes"). A mode hides a part (the header, the filter, the per-row
  button, More), never copies it. `shop` is the unread notices of the Shop's kinds (`SHOP_NOTICE_KINDS`, today
  `shop_bought_draft`), compact: no header and no day groups, each row's **Archive** button and swipe (with Undo),
  nothing at all when there are none. `page` puts the same rows and day groups (`NoticeRow`, `NoticeDays`) under its
  type headings (21.12.2026) — the headings are the page mode's part, never a second list.
- **A notice that waits for an answer or a fix stays in Unread when opened** (a lead decision, 09.12.2026, changing
  217's "opening the thing marks it read and acted" for these kinds; why — the owner's report: "when I open the
  notification centre it does not show unseen ones.. Some how they disappears."). Opening one — its row or its push —
  marks it acted on only (`setNoticeActed`, reading the one list `NOTICE_WAITS`, the registry's `waits: true`); it
  leaves Unread when the database archives it, or when the owner archives it by hand (its button, a swipe, Read all).
  Each has such a path, so none sits in Unread for ever:
  - `sign_in_failed`: its settle — a fresh sign-in written for that service (212/214's `sign_in_settle`), or TMDB
    answering again (218's `media_watch_apply`);
  - `claude_key_rejected`: its settle — Anthropic answering a call again (`claude` calls `notify_service_settle`);
  - `supplement_due`: the dose taken or skipped (217's settle triggers), or 223's night job the day after;
  - `icloud_series_new`: its answer, Accept or Decline (or the series or calendar removed; a calendar's grouped notice
    when none of its series waits), 221;
  - `icloud_held`: its answer, Send or Keep, or the hold ending by itself (221);
  - `connection_stopped`: the connection's next good run, a reconnect or a disconnect, or its job switched off
    (248's `connections_settle`, every 15 minutes). Not its service's sign-in notice: that one holds a new stop back, but a
    stop already said stays beside it.
  Not these: `sign_in_expiring` and `claude_key_expiring` (their settle fires only when a new end date is written, and
  each 14/7/1-day mark is a new notice, so they would pile up in Unread), `weekly_report_failed` (only a re-run of that
  week archives it), and the film news (opening it is seeing it: one "read" with What's new).
- **Opening a notice** marks it read and acted on (a waiting kind: acted on only, above), then opens the thing by the kind's fixed way: a Shop thing opens its
  popup by id at its Purchase, a film or TV notice opens into its panel under its row (read once its list is left, not when the panel closes;
  below), everything else its page (`noticeRoute`: a dose its day's dose sheet, a ready report `/home?report=<id>`). Nothing is
  ever opened from an address stored in a row — there is none; the only row values an address carries are a day and the
  report's uuid, both typed columns checked again in `noticeRoute`.
- **Settings → Notifications** (`?tab=notifications`, `NotificationSettingsTab`): first the **Notification center**
  entry (21.12.2026; the option the owner chose: "Settings gets a "Notification center" entry that opens it") — one
  row, "Every notification, by type", with the unread count and a chevron, that opens `/notifications`; then this
  device's push switch (moved here from Appearance) in the **Devices** card with the account's devices under it (223,
  below) and **What the app tells you** — every kind with a picker: **In app** (only the bell),
  **Now** (a push within 15 minutes), **Morning** (one line in the morning push), **Weekly** (Monday's 08:00 digest).
  The list is the code registry, grouped by the center's types, so it is also how the owner sees what the app watches.
  A kind with no choice saved goes where its default says. Each type's rows are `NoticeGroupChannels`, which the
  center's ⚙ on a type heading opens too (one component). On a phone: the entry, Devices, then the kinds; from the
  laptop step the entry over the kinds, Devices beside them.
- **The Claude API key's dates** are on the Anthropic card in Settings → Subscriptions (connections live in one place;
  `ClaudeKeyDates`): **Made on** (default today), **Lasts** (a number of days or months) and, optionally, the key's
  **Last 4** characters (to tell keys apart). The card shows the end day before the save ("Ends 26.11.2027 (in 365
  days)"); **Save** keeps the dates, **Delete** asks and then says "Key dates deleted · Undo". The app never reads the
  key (owner decision 25.11.2026: an Admin API key that could read it can also create and delete keys — too much
  power for one date).
- Shop's **Needs a look** shows the bell's list in its `shop` mode, after the urgent rows (due today or soon, money to
  claim) and before the rest (owner, 27.11.2026); the button's count adds the unread Shop notices. One query
  (`useShopNotices`, `qk.notifications.feed('shop', true)`) feeds the list and the count; reading a notice in the bell
  reads it in the Shop. Its old notice row (`noticeLooks`, `noticesApi.ts`, Got it → "Put away") is gone; a notice whose
  thing was later put back on the wishlist by hand now still shows (as in the bell) until it is read. In the sheet the
  `shop` mode takes Needs a look's row geometry (padding, a 28 px icon tile, the title's weight), so the rows line up.
- **The thing's record** keeps its nudge: an unread "Bought through a plan" notice of the thing shows as the record's
  nudge line in the bell's words ("Bought through a plan: check the purchase", `recordStory.nudgeFor`, after an urgent
  row of the thing); **Check** opens the Purchase section and reads the notice as acted on (as opening it from the bell).


## The kinds

| Kind | Made by | Default | Opens |
|---|---|---|---|
| `sign_in_failed` | Trakt (401 / `invalid_grant`), Strava (a 401 to the refresh — a 400's body is undocumented, `docs/integrations/strava.md`), Google (`google-tasks-sync`, `calendar-token`: `invalid_grant`), Apple Calendar (the iCloud timer: Apple refused the password), PlayStation (214: `psn-api`'s refresh answered without an access token), TMDB (218: `media-watch` when TMDB refuses or lacks the server's read token — "TMDB needs a working key"; the next stored batch archives it) — through `notify_service_problem`. "PlayStation needs you to sign in again · Connect it again in Settings → Subscriptions" | Now | Settings → Subscriptions |
| `sign_in_expiring` | The nightly job: PlayStation's `psn_tokens.npsso_expires_at`, 14, 7 and 1 days before | Morning | Settings → Subscriptions |
| `connection_stopped` | 248: `connections_check`, once a day (05:50 UTC) — a watched connection has been silent longer than it may be (**A connection that stopped** below). One per silence: its code in `service`, the Oslo day it has been silent since in `due_on`. "Apple Health has sent nothing since 21.12.2026 · Open Health Auto Export on the iPhone" | Morning, its first line (the lead's reading of the owner's answer, 24.12.2026) | its card on Settings → Subscriptions (`&card=<code>`) |
| `claude_key_rejected` | `claude` when Anthropic rejects the key | Now | Settings → Subscriptions |
| `claude_key_expiring` | The nightly job: the key's end day as typed, 14, 7 and 1 days before | Morning | Settings → Subscriptions |
| `shop_bought_draft` | 211's plan-effect trigger (a ticked Shop plan bought the thing) | In app | the Shop thing's popup |
| `follow_new_title` | A follow's new film (`media_follow_events`, 119), written by the server | Weekly | its panel in the center (`/notifications` from a push) |
| `follow_trailer` | A follow's new trailer, written by the server | In app | its panel in the center |
| `release_reminder` | 217: `notifications_release_due(user)`, called by push-send's morning run (122's reminders: the nearest mark of 30/7/1/0 days not sent yet; every passed mark written to `sent_offsets`). "Dune comes out in 1 week · Release date 10.12.2026" | Now | its panel in the center (film or show) |
| `supplement_due` | 217: `notify_supplement_due(user, schedule, day, time)`, called by push-send's supplements run for each claimed dose; one per dose. "Kreatin not taken yet · 08:00 · 5 g · dose of 03.12.2026" (the time from the dedupe key, the amount from the schedule) | Now (the reminder's own push) | the day's dose sheet |
| `weekly_report_ready` | 217: `notify_weekly_report(user, report)` from `claude` when a scheduled report is ready (inside 07:00–22:00 Oslo). "Weekly report is ready · Week 23.11.2026 – 29.11.2026" | Now | `/home?report=<id>` |
| `weekly_report_failed` | the same call when the report failed (a later ready one archives it) | Now | Developer → AI → Learn → Batches |
| `day_story_ready` | 226: `notify_day_story(user, story)` from `claude` when the owner's scheduled day notes are ready (the day story until Diary v2, 14.12.2026) (inside 07:00–22:00 Oslo; a rewrite from the app and a failure write none); the story's day as `due_on`, one per day (`day_story_ready:<day>`), no link, no text of the notes. "Your day's notes are ready · 12.12.2026" | In app (owner, 13.12.2026: "In the app only (Recommended)") | that day's Diary (`/daily?date=<day>&view=diary`) |
| `ai_rolled_back` | 217: `notify_ai_rolled_back(user, job)` from `claude` when the tripwire rolls a learned change back; the job (a code, `^[a-z_]{1,40}$`) is kept in the dedupe key and shown as words | Now | Developer → AI → Learned |
| `wish_period_start` | 217: the nightly job, one per period (wishes sharing a name, or unnamed the same dates; ideas or planned) starting today, linked to its first wish. "This winter starts today — 3 things on your list" (name and count read at read time) | Morning | Wishes |
| `morning_summary` | 217: `notify_delivery(user, 'morning_summary', title, lines, notice ids)`, called by push-send's morning run as it sends the morning push: one per Oslo day, its day as `due_on` (the day heading shows it), written read and pushed; its words in `notification_deliveries`. "Morning summary" | the push itself (no channel to choose) | opens on what it said; Home |
| `weekly_digest` | the same call from the weekly run, as it sends Monday's digest (its words and the ids it carried). "Weekly digest" | the push itself | opens on what it said |
| `season_announced` | 218: the daily check (`media_watch_apply`) — a library show's season number grows. "Severance: Season 3 announced" | Now | its panel in the center (`/notifications?notice=<id>` from a push) |
| `season_premiere` | 218: a season's start day, new or moved; the show's reminder follows it. "Severance Season 3 starts 14.03.2027" | Now | its panel in the center |
| `title_trailer` | 218: a trailer key the title never had. "New trailer: Dune: Part Three" | In app | its panel in the center |
| `cinema_date` | 218: a film's Norwegian cinema date, announced or moved; its reminder follows it. "Dune: Part Three in Norwegian cinemas 18.12.2026" | Now | its panel in the center |
| `streaming_arrival` | 218: a streaming service in Norway the title was not on. "Dune: Part Two is now on Netflix" | In app | its panel in the center |
| `digital_release` | 242: the daily check (`media_watch_apply`) — a bookmarked film, or a library film neither Completed nor Dropped, gets its Norwegian digital date (TMDB's release type 4) or the date moves, "The Quiet Harbour: digital in Norway 14.02.2027 · Digital release in Norway · 14.02.2027"; and once when the day has come, "The Quiet Harbour: out digitally in Norway · Out digitally in Norway · 14.02.2027". The day is its `due_on`; its moment (`ahead` / `out`, the event's own, as the extra) fixes its words, which never follow the reader's day. One unread notice per film: a new one archives the earlier ones, a moved date archives the ones it makes false. Never twice for one date, never a date more than 30 days old, nothing from the first comparison of a film followed before 242 (`docs/features/media-alerts.md`, "Digital release") | Now (the owner's answer, 22.12.2026: "Push to phone (Recommended)", an option the lead offered) | its panel in the center |
| `subscription_renews`, `return_ends`, `warranty_ends` | 254: `deadlines_daily()`, once a day (05:42 UTC) — a subscription renews, a return period, a complaint right or an extra warranty ends ([dates.md](dates.md) → The notices) | Morning | the subscription's or the thing's popup |
| `important_date` | 254: the same job — a birthday, an anniversary or another yearly day, on the days before chosen for it. "Ola Nordmann’s birthday in 7 days · Turns 40 · 31.12.2026" | Now | the date's popup |
| `icloud_series_new` | 221: a trigger on the import's `icloud_import_series` — a new repeating event in a picked iPhone calendar, waiting (`asked`, or `unsupported`: only Decline). One per series, "New repeating event: Gym · Every week on Mon" (the rule in words, built in SQL from the stored app rule, never the raw RRULE); on a calendar's first import one for the calendar instead, "8 repeating events on Home wait for your answer" (the count read live); at most 10 series notices per Oslo day, then one such calendar notice per calendar and day. An answer archives it as acted on; once none of a calendar's repeats waits, the calendar's is archived too | Now | the series sheet (`/settings?tab=calendar&series=<uuid>`); a calendar's: Settings → Calendar |
| `icloud_held` | 221: `notify_icloud_held(user, calendar, count)` from the import — more than 20 deletes at once held back: removals on the iPhone ("Held back: 34 events deleted from Home on the iPhone", linked to the calendar) or the app's deletes to Apple Calendar ("Held back: 21 deletes to Apple Calendar", per account, more than 20 in an hour). One unread per way; the answer on the iPhone calendars card — Send or Keep for the app's deletes, Delete (with Undo) or Keep for the iPhone's removals — or the hold ending archives it (`notify_icloud_held_settle`) | Now | Settings → Calendar (the iPhone calendars card) |
| `icloud_import_changed` | 221: `notify_icloud_import_changed(user, change, calendar, series)` from the import — it let something go, by a fixed reason code (`calendar_gone` \| `rule_unsupported` \| `app_deletes`, kept in the dedupe key with the Oslo day; the words are the registry's): "Home is gone from your iPhone · Its items stay in the app, hidden" (linked to the calendar), "Repeat changed on the iPhone: Gym · The app can’t follow it · kept as it was" (linked to the accepted series), or "The app deleted iPhone events today · Said once a day · Activity lists each one" (linked to nothing; asked after every delete the app sends, so steady deletes are never silent — guardian review, 07.12.2026). One per thing and day | In app | Settings → Calendar (the iPhone calendars card) |

**A film or TV notice's panel (21.12.2026).** The owner, 21.12.2026: "Also notifications like xxx is not streaming in
norway it says; where? is it on cinema? anyhting new on cinema? those should show more info when clicked (takes me to
notification center) and in notification center it self." Asked what a tapped notice should show, the owner picked all
four options: Where to watch, Cinema status, What's new and Title basics. The options' descriptions, written by the
lead, which the owner picked: "Every service in Norway: subscription (Netflix, Viaplay…), rent and buy, with prices where
known, and a link to each." · "In Norwegian cinemas or not, the cinema date, and whether it's showing now." · "What
changed: new season, premiere date, trailer (playable), next episode." · "Poster, year, rating, short summary, and a
button to open the title or plan to watch."

- **Which notices:** the nine film and TV kinds (`NOTICE_MEDIA_KINDS` in the registry, the Films & TV type group):
  218's five, 242's digital release (22.12.2026), the follows' two and the release reminder. Before, a row opened the title's popup straight away, and a
  follow's or a reminder's push went to Media.
- **Tapping its row** (every mode of the one `NotificationList`: the bell's drop-down and the page) opens a panel under
  it (`NoticeMediaPanel`; a chevron on the row says so), and tapping again closes it. **Its push** lands on
  `/notifications?notice=<id>` (`noticeRoute` gives `/notifications` for these kinds, `withNoticeId` adds the id): the
  shell's `useNoticeLanding` checks the uuid and hands it to the center (`useNoticeFocus`); the page reads that notice
  by its id (`useNoticeFocusLanding`: read or not, only the account's own rows answer) and opens its row, scrolled into
  view — kept in the Unread list in its place by time while the owner is there (`withFocused`), also when it is older
  than the loaded page or was archived elsewhere. Any other kind's id on `/notifications` is read at once, as every
  landing was; an id that names no notice of the account opens and reads nothing. A push sent before 21.12.2026 still
  lands on `/media?tmdb=<id>&type=<movie|tv>` and opens the title's popup there (`useNoticeTitleLanding`, unchanged).
- **When it is read** (a lead decision, 21.12.2026 — **a question for the owner**): closing the panel reads nothing. A
  notice whose panel was opened is read and acted on when its list goes away — the page or the drop-down left, the tab
  or type changed — so the row stays in place while the owner is there, and it is gone when they come back, as any
  tapped notice is. Its own read (`useReadOpenedNotice`, silent: the opened panel showed it, and the list is gone; the
  row's `useOnLeave`). Its own Archive (or Unread) button or swipe makes leaving read nothing more, so Undo stays exact.
  Why: read = archived, so reading it on opening took the row and its panel out of Unread at once, and reading it on
  closing archived it without a word. To ask the owner: is "read when you leave the list" what they want, or should an
  opened film notice stay in Unread until archived by hand?
- **Title basics:** the poster (TMDB's image host, a checked path), the name, year, Film or Series, TMDB users' rating
  (`★ 7.4/10`, only with votes), the summary (three lines, **More** in place), **Open** (the title's popup, the one
  opener `useOpenNoticeTitle`) and **Plan** (the shared `PlanThingButton` → `usePlanThis`, linked to the library entry
  when the title is in the library; a season's start day still to come is the plan's day; "Planned DD.MM.YYYY" while
  it has an open plan).
- **What's new:** a show's next episode ("Next episode S3E1 · 14.03.2027", TMDB's `next_episode_to_air`, the popup's
  words) and **Trailer** — the newest YouTube trailer or teaser, official ones first (218's rule for the trailer
  notice), played in the one player the title popup also uses (`TrailerFrame`, YouTube's no-cookie host, loaded only on
  the tap): on a phone right under the Trailer row, at a laptop's width under both columns, and scrolled into sight when
  it starts (smoothly unless Reduce Motion is on); "No trailer yet" when there is none. What the notice says changed is
  the row's own title and second line, right above, so the panel doesn't say it again.
- **The cinema and where to watch are one component, `TitleWatchFacts`** (`src/features/media/components/`), on the
  pure `titleFacts`: the panel and the **title popup** (`MediaDetailInfo`) both render it, so one title gives one answer
  everywhere (21.12.2026: the popup's own Streaming row — subscription logos only — answered differently and is gone).
  - **Cinema in Norway** (films; a lead decision, 21.12.2026 — `titleFacts.cinemaStatus`): the cinema date is the
    earliest Norwegian theatrical release (type 3, the date the `cinema_date` notice names), else a limited one (type 2).
    "Opens in cinemas 03.01.2027" before it; "In cinemas since 18.12.2026" from that day until a Norwegian digital
    release (type 4), a Norwegian service (any group below) or 90 days; "Opened in cinemas 18.12.2026" after; "No
    Norwegian cinema date" without one. The words state only TMDB's dates: the 90 days (`CINEMA_RUN_DAYS`) are **a
    builder's decision**, a guess (TMDB says when a film opens, not when it stops showing), so the screen never claims
    "showing now" or "not showing". TMDB's answer without its release dates (an older copy kept on the device) shows no
    cinema part until it is read again.
  - **Digital release in Norway** (films; 22.12.2026, `titleFacts.digitalRelease`): the earliest Norwegian release of
    TMDB's type 4 (Digital), the day the `digital_release` notice names — "Comes out 14.02.2027" before it, "Out since
    14.02.2027" from that day on. Shown only when TMDB lists a Norwegian digital date (most films have none: no "no
    date" line), between the cinema and where to watch, in the panel and in the title popup alike. It states the date
    only; how the film can be watched is where to watch, right under it.
  - **Where to watch:** Norway's services, grouped Subscription (TMDB's `flatrate`), Free (`free` and `ads` — **a
    builder's decision**: TMDB lists them beside the three ways named in the option), Rent and Buy, each by TMDB's
    display order, each service once, at most 12 a group, each a plain label (its logo and name). When TMDB lists nothing
    for Norway it says "Not streaming in Norway yet" first, then — under its own title, "Where to watch (TR)" or "Where
    to watch (US)" — Turkey's services, else the US's (the popup's order before; any other country is never shown), so
    another country's service never reads as Norway's. **TMDB's API gives no link per service and no prices**: one link
    at the end, **Offers ↗** (not "TMDB": the title popup's own TMDB link goes to the title's page), opens TMDB's watch
    page for the title in a new tab
    (`https://www.themoviedb.org/<movie|tv>/<id>/watch?locale=<NO|TR|US>`, built from the title's checked id, never the
    answer's `link`), where JustWatch's link to each service is; "Rent and buy: prices on the service" (or the one of
    them listed), never a made-up price. Credited "Streaming data: JustWatch" (TMDB's terms) — one credit on screen: a
    `streaming_arrival` row's own credit gives way while its panel is open, and the panel shows it in every state.
- **Data:** the title popup's own cached TMDB read through the browser's existing path (`useMovieFull` /
  `useTVFull`, `qk.media.tmdbQuery('full', …)`, `VITE_TMDB_READ_TOKEN` as a Bearer header — no key added anywhere),
  asked for only once a panel opens; a film's read now also brings its release dates (`append_to_response` +
  `release_dates`), so opening the popup after the panel reads nothing again. Every field passes `titleFacts`'
  checks (`src/features/media/titleFacts.ts`, `docs/integrations/tmdb.md`); the panel sits in an `ErrorBoundary`, and a
  failed read is one line with **Try again**. The panel's code loads apart (`lazyPart`), once the list has such a row.
- **Layout:** an inset tile under the row (`bg-surface-2`, never a card in a card); on a phone and in the bell one
  column, on the page at a laptop's width the parts side by side (`@container`: What's new beside the cinema and where
  to watch). Opening brings the row and its panel into view (the bell's list scrolls).
- **Not verified** (21.12.2026): a real push tapped on the iPhone landing in the center; a live TMDB answer (the panel
  was run on the harness's made-up answers and TMDB's documented examples only); the YouTube player playing (the
  harness blocks YouTube); the panel in a weekly digest's carried rows; the bell's drop-down at 402 px wide.

A `streaming_arrival` row shows JustWatch's credit once, under its second line (`DATA_CREDIT`), except while its panel
is open; the push carries its own
(push-send).

The morning summary and the weekly digest **are** the pushes, so Settings shows them as "Always: it is the push itself"
and `notification_prefs` refuses a row for them. Each is **written already read**, straight into the Archive: the owner
saw the push, so it adds no daily badge, and every past one stays readable there with what it said.

The registry is `src/features/notifications/notificationKinds.ts` (`NOTICE_KINDS`: label, hint, default, type group,
tone). Its text
block (`<notification-text>`: titles, second lines, routes, the push and the morning line) is copied verbatim into
`push-send`; `verify-notifications` compares them. The defaults are also SQL's `notification_default_channel` (the newest migration that lists them, 248);
`verify-db-notification-center`, `verify-db-media-alerts` and `verify-db-icloud-import-notices` compare them and the kind lists.

**The iPhone calendar kinds (221)** read their names from the import's server-only tables (220: the browser has no right
on them) through two SECURITY DEFINER readers, `icloud_import_notice_name` and `icloud_import_notice_extra`: a series'
summary or a calendar's name (cut to 200), the rule in words (`icloud_import_rule_words`, a hand-mirrored copy of
`importRuleInWords` in `icloudImportRules.ts` — `repeatSummary` (a yearly one as "Every 12 months on the 14th", as the app says its own repeats — never a DD.MM day), then "· 10 times" or
"· until 31.12.2026": `verify-notifications` checks the TypeScript gives the words the database scenarios expect), how many of
a calendar's repeats wait, and nothing else — never an href, a uid or an etag. They answer only for the caller's own rows
(`auth.uid()`), or for a call with no user outside the browser's role (push-send's claim). The held count is in the dedupe
key the producer builds (`icloud_held:in-34:<calendar>:<day>`, `icloud_held:out-21:account:<day>`). A deleted event is
not a notice: every delete, either way, is in Activity (the audit log; owner, 07.12.2026: "if deleted we still
have/should have the log so its fine").

## How it is stored (212, 217)

- **Read = archived (217).** Unread = `read_at` empty, Archive = `read_at` set. No separate `archived_at`: every way a
  notice is dealt with already sets `read_at`, and a second state would leave "read but not archived" notices the owner
  never asked for. `notification_feed(..., p_archived)` reads the Archive tab (index `notifications_user_read`).
- **What a push said (217):** `notification_deliveries` keeps the morning push's and the digest's title and lines
  exactly as sent (cleaned by `noticePlain` in push-send, checked again by `notify_delivery`: no control, format or bidi
  character, bounded) and the ids of the notices they carried, keyed by the notice. Written only by `notify_delivery`
  (service role); the browser reads its own (row level security, owner lock); never shown as a link.
- **The morning push's lines (217):** `notification_morning_lines` (account → tasks, training, supplements; audited,
  owner lock). No row = every line, as before. A switch moves at once (the cached choice is patched, put back if the
  save fails) and writes only its own column. With nothing to say (every line off, no Morning notice) no morning push
  goes and nothing is recorded; the Now notices still go.
- **Nothing is deleted behind the owner's back (217).** No retention job. A removed follow event archives its notice
  (before: deleted it). The one delete left is 211's Undo of a plan tick, which takes back the notice that tick made.

- `notifications` (211) gets `service` (an allow-list code), `due_on` (the end day of a sign-in or key), `acted_at`
  (the owner opened the thing from it) and `pushed_at` (push-send's). Each kind has **one shape** (a check: what it
  links to, which service, whether it has an end day); an unknown kind is refused. There is still **no text and no URL
  column**: titles and routes come from the registry, the thing's name from its own table at read time. The dedupe key
  is built only in SQL (`kind:part[:part[:part]]`, lower-case letters, digits, `_` and `-`).
- Rows are written only by `notify_row()` (SECURITY DEFINER, service role only). 211's `notify()` keeps its arguments
  and goes through it. The browser reads its own rows and may set `read_at` and `acted_at` (a column grant), nothing
  else; it can't insert or delete.
- `notification_feed(limit, before, unread_only, kinds)` (SECURITY INVOKER) is the screen's read: the caller's own rows,
  newest first, at most 200, with the thing's name (`notification_subject`) and a film's TMDB id; `kinds` (214, null =
  all) narrows them for Shop. 214 dropped the three-argument function and made it again with the fourth argument (two
  would make PostgREST's call ambiguous); a call without kinds is answered by its default. 217 dropped that one and made
  it again with a fifth argument, `p_archived`, and two more columns: the thing's media type (`movie`/`tv`) and its TMDB
  poster path, only when it matches `^/[A-Za-z0-9_-]{1,100}\.(jpg|jpeg|png|webp)$` (checked again in the app, which adds
  TMDB's fixed image host). Its names come from `notification_label` (the thing's name; a rollback's job). Before 212
  (or, asked for kinds, before 214; for the archive, before 217) the app reads 211's columns without names; before 211
  it shows none.
- `notification_prefs` (account, kind → channel; audited, owner lock). `notification_channel(user, kind)` = the
  owner's choice, else the default.
- `integration_expiry` (account, service `anthropic` → start day, duration, `ends_on`, optional `key_hint`; audited,
  owner lock). `ends_on` is the database's: a trigger works it out from the start and the duration (months as Postgres
  adds them: 31.01 + 1 month = 28.02); `keyExpiry.ts` shows the same day in the form. `key_hint` takes exactly 4 key
  characters.
- A new end day (a renewed PlayStation sign-in, new key dates) puts the old warnings away (read), so the bell never
  shows an old date.

## What makes a notice

- **Followed films:** a trigger on `media_follow_events` makes one notice per event — only when the server wrote the
  event (an allow-list: `current_user` is `service_role`, `postgres` or `supabase_admin`): the browser can write that
  table (119's policy), and a row it writes must not become a notice. A removed event (the follow check's clean-up, an
  unfollow) takes its notice along.
- **Film news has one "read"** (owner-critic, 26.11.2026): marking an event seen in Media → What's new reads its
  notice, and reading or opening the notice marks the event seen; making the notice unread again (its Undo) makes the
  event new again. The notice → event direction is a SECURITY DEFINER trigger that touches only the one event the notice
  links to, of the notice's own user.
- **The nightly job** `notifications_daily` (pg_cron `lascis-notifications-daily`, 05:40 UTC — before the morning
  push): for every PlayStation sign-in and Claude key that ends within 14 days, one notice per end day and mark
  (14, 7 or 1; days are Oslo's). A missed night gives only the current mark, never a burst; a passed day gives none.
- **Deadlines and important dates** (254, 26.12.2026): `deadlines_daily` (pg_cron `lascis-deadlines-daily`, 05:42 UTC), each
  account on its own; what is no longer true is archived by triggers on `service_subscriptions`, `shop_items` and
  `important_dates` ([dates.md](dates.md)).
- **A refused sign-in or key:** `notify_service_problem(user, service)` (service role only; the service is an
  allow-list) writes at most one per service and Oslo day, and none while an unread one about that service is there.
  The functions call it best effort: a failure there never changes their answer.
- **Reconnecting settles it:** a fresh sign-in written to `trakt_tokens`, `strava_tokens`, `user_calendar_tokens`,
  `icloud_credentials` or `psn_tokens` (214; a connect, or a refresh that worked — each writes the refresh token or the
  password) reads that service's unread failure notice; `claude` calls `notify_service_settle(user, 'anthropic')` after
  a call Anthropic answered, which reads "key rejected" (never a trigger on the ledger, 194's rule).
- **PlayStation (214, owner 27.11.2026: "should it also tell you when its sign-in fails?" — "yes"):** `psn-api` refreshes
  the access token (about an hour) from the stored refresh token. The community `psn-api` package (2.18.1) hands back
  Sony's token answer without checking it, so a refused refresh token comes back as an answer with **no access token**
  (Sony documents nothing; the shape is the package's source — `docs/integrations/playstation.md`). That is the refusal: `psn-api` calls
  `notify_service_problem(user, 'psn')`, answers `reauth_required` as before and **writes nothing** (before 214 it wrote
  the dead answer back, moving the token's expiry an hour on and firing nothing useful). A network failure or a page
  that is not JSON throws and is no sign-in failure. The function only runs when the app asks (Games), so the notice
  comes the first time the app uses PlayStation after the sign-in died — not on a timer. **False alarm:** any JSON answer
  without an access token counts, a 429 or 5xx with a body too; it heals by itself at the next refresh that works (the
  trigger reads the notice). The notice call is in try/catch: a failed notice never turns `reauth_required` into a 500. The nightly 14/7/1-day
  warnings (`sign_in_expiring`) still come before the npsso's own end day.

## A connection that stopped (248, 24.12.2026)

> Owner, 24.12.2026: "Continue to make the connections, apis and integrations better and bullet proof". The lead offered a
> daily check that notices when a sync has stopped, a notice that clears by itself when it works again, and the time each
> last worked on its card in Settings → Subscriptions, and asked how it should tell. The owner: "In the app plus one push
> to my phone". And: "Skip Strava".

Everything below is the lead's or the builder's reading, not the owner's words.

- **One model, in the database:** `connection_watch(user, now)` answers for each watched connection: is it set up, when
  did it last work, since when is it silent, how many days may it be, has it stopped, does an open sign-in notice already
  say why. The daily check, the settling and the cards (`connections_status()`, `docs/features/settings.md` → Last worked)
  read this one function.
- **"Worked" means all of it went through.** A sync that runs but always fails, one calendar that can't be read, or one
  change that never gets out is a stop too, and the words say no more than is true: "has **not fully** synced since …".
  Such a stuck part sets the day only while the rest still works; once nothing has worked for a day, the day is the last
  good run's — a stop of its own, so a stuck change never hides that later everything stopped (security review, 24.12.2026).

  | Connection (its code) | Last worked = | Watched when | May be silent |
  |---|---|---|---|
  | Google Tasks (`google`, every 20 min) | `google_tasks_sync_state.last_success_at` (a run without a problem in a list), but not after a change was queued that was tried and is still not at Google (`google_tasks_outbox`) | its sign-in is stored | 1 day |
  | Apple Calendar (`icloud`, every 5 min) | the newest clean read of any calendar, but not after the last clean read of one that fails now (`icloud_sync_state`; a picked iPhone calendar's `last_ok_at`), nor after an event was queued that was tried, or is due, and is still not in iCloud (`icloud_outbox`) | connected | 1 day |
  | Trakt (`trakt`, twice an hour) | `trakt_sync_state.last_ok_at` (a run without a problem), but not after a change was queued that was tried and is still not at Trakt (`trakt_outbox`; not a removed play that waits for Trakt's id, nor a note a free account may not send) | connected and imported once | 1 day |
  | Day notes (`anthropic`, each morning) | the night's own row in `ai_day_stories` that is ready, or skipped because the day had too little to tell; never notes written by hand | it worked once; AI and the job are on (Developer → AI) — switching them on starts the clock | 3 days |
  | Film and TV news (`tmdb`, once a day) | `media_title_state.checked_at` | there is a film: a show is read only when TMDB changed it, so with shows alone a quiet day means nothing. The clock starts with the oldest film, so a first film waits for its first morning | 3 days |
  | Shop prices (`shop_prices`, once a day) | `shop_price_watch.last_ok_at`: a price was read | a followed link had a price before (`shop-price`'s own rule for what it follows; not a shop the app may not read) | 3 days |
  | Apple Health (`apple_health`) | when the newest day of any metric last arrived (`health_metrics.synced_at`), never a night typed in by hand | something arrived once | 3 days |
  | Odin 3 (`odin`) | `esde_sync_runs`: when a run that went well last reached the server | one did | 14 days |
  | Kobo (`kobo`) | `kobo_feed_state.last_sync_at`, else the last catalogue read | either once | 30 days |

  The days are the lead's; they stand in that function alone. A nightly job's three are two missed nights and the one not
  due yet. The devices' are long because leaving them alone is no fault: the notice says so ("Not in use? Then all is
  well").
- **Two stamps of its own, no sync changed:** Trakt's `last_sync_at` and an iPhone calendar's `last_read_at` move on a run
  with problems too, so 248 gives both tables `last_ok_at`, kept by a trigger (`sync_last_ok`) when a run is stamped with no
  `last_error`. At the deploy it starts at the stamp of then: a sync that had been failing for weeks starts its clock there.
- **Held deletes and an iPhone event with guests** that waits for the owner's Send are not counted as unsent: they wait for
  the owner, not for iCloud.
- **Not watched, and why:** PlayStation, Steam, IGDB, the weather, currency, news and trains are read when a page opens:
  no rhythm, so no alarm. **Hevy:** its only trace of a run (`hevy_workout_events_cursor`) moves when the owner presses
  Sync, and its webhook only calls when a workout is saved — nothing says "it works" on a quiet day. **Strava:** the
  owner's word above.
- **Never an alarm** for a connection never set up or disconnected, for one whose job is switched off, for one with **no
  good run on record** ("has not worked yet" is on its card; a trace that is merely missing raises nothing), and for one
  whose sign-in notice already says it (`sign_in_failed`, `claude_key_rejected`: that one says what to do). A sign-in notice
  counts when it was made after the last good run (or the last connect): an older one made unread again is about another
  time. One the owner archived by hand counts for a day more — the next run writes a new one if the sign-in is still
  refused — so the morning after brings no second notice about the same thing.
- **The notice:** one per silence. Its dedupe key is the connection and the Oslo day it has been silent since, so it is
  not repeated the next day, nor after the owner archived it by hand. It waits in Unread (`waits`) and is archived by
  `connections_settle`, every 15 minutes while one is unread, once it is no longer true. So opening the app clears it
  within those 15 minutes when opening is what made the sync run — the app itself writes nothing.
- **The push:** Morning. A stopped connection is the **first line** of the morning push (`noticeStopLine`), before the
  owner's own lines: it is its one push, and a lock screen cuts a push at its end. Several are one line: "5 connections
  need a look: Google Tasks, Trakt, Apple Health +2". The check runs at 05:50 UTC, before that push (07:00) and after the
  night's price check (05:23), never at night. Set to Now, they are the same one line in one push.
- **One push for each problem.** A connection that worked for a while and stopped again within a week of its last pushed
  notice (the week is the builder's number) is told in the app at once, by a notice that waits with its push (`:quiet` on
  its dedupe key, stamped so no push-send run takes it). When the week is over and it is still stopped, the notice proper
  takes its place and is pushed, once. If the owner archived the waiting one, it was seen: no push. With the kind on In app
  the waiting one stays the only one. So a connection that flaps for a month brings a push a week at most.
- **Each account on its own:** an error while one account is checked undoes that account's part only, is written to
  Developer → Errors ("The daily connection check failed (22008)": the code, never data), and leaves its
  `connection_checks` as it was, so its page says so after two days.
- **Who watches the watcher:** the check writes when it finished (`connection_checks`, one row per account). It is the
  tenth row of the model (`daily_check`, 2 days), so when the database's timers stop, Settings → Subscriptions says "The
  daily check last ran …: no notice comes when a connection stops", and the cards still tell the truth: they are worked
  out when the page is opened. A table for one time: nothing else the app stores says that the check ran, and pg_cron's
  own log depends on Supabase's rights and clean-up.
- **Its card:** the address carries the connection's code (`/settings?tab=subscriptions&card=odin`), one of a fixed list
  on both sides. The type it sits under is **Connections** (until 24.12.2026 "Sign-ins"; a lead decision: the type now holds
  more than sign-ins).
- **Open:** a connection that was set up but never worked once is told on its card only; Hevy has no trace to watch; a
  spent AI budget stops the day notes and brings this notice, whose reason is on the Diary.
- **Checks:** `verify-db-connection-watch` builds a database from **every** migration (the real tables of eleven
  features) and runs 130 scenarios with the clock as an argument; `verify-connection-watch` the page's side;
  `verify-notifications` the words and the real push-send's morning. **Not checked anywhere:** a real morning on the live
  database, a real push on the phone.

## Devices (223, 09.12.2026)

> Owner, 09.12.2026: "Do a full check of notification center. It does not work properly. One example as attached it
> sendes duplicate notification." — on which devices get pushes: "Push only to mobile." A list of the devices in
> Settings, with Remove, was the lead's proposal, which the owner accepted on 09.12.2026: "Yes (Recommended)".

- **The likely cause of the duplicates** (not confirmed on the live data): the owner's screenshot shows three identical
  pushes, all stamped "now" — they arrived together, not as hourly repeats. `push-send` posts each message to every row
  `push_live_subscriptions` returns; rows were unique only by `(user_id, endpoint)`, the app saved its current endpoint
  on every start and nothing removed the same install's older endpoints, and a row stayed live while its login existed
  — so one phone could hold several live rows.
- **One subscription per install:** `push_subscriptions.device_id` is a uuid the app makes once per install and keeps
  in this browser (`localStorage` `lasci.push.deviceId`, `src/shared/push/pushApi.ts`; checked when read). Every save goes
  through `push_subscription_save`: the app's start (`refreshThisDevicePush`) and turning notifications on
  (`usePushNotifications`). It keeps one row per install — the install's older endpoints go, and so do the rows saved
  before 223 (no install id) that this login saved or that name the same kind of device ("iPhone", "Mac · Chrome"),
  whatever their login or system version: every real install saves itself again on its next start. So the stored
  duplicates go at the iPhone's first start on the new version. A removed row is never cleared this way (it carries its
  removal).
- **The install id stays across a sign-out** (a decision of this PR, not the owner's): it names the install, not the
  account. Every row is the signed-in account's own, so the next account on the install saves and lists its own rows
  only. Sign-out and turning notifications off delete this install's rows (`push_subscription_forget`: by its install
  id, and by its address when the browser still has one); a failed delete on turning off is reported and nothing
  changes.
- **Push only to mobile** (owner, 09.12.2026: "Push only to mobile."): `device_kind` (`mobile` | `desktop`) is the
  server's reading of the stored user agent, written by the trigger on every write (no writer sets it). **Mobile is
  read as phones and tablets — the lead's reading of the owner's word:** iPhone, iPod, iPad and every Android device
  (tablets too); an iPad that asks for the desktop site sends a Mac's user agent, so a Mac user agent from a touch
  screen (`touch_screen`: the browser's `navigator.maxTouchPoints > 1`) is an iPad. Every computer (Mac, Windows,
  Linux, Chromebook) is desktop. `push_live_subscriptions` returns mobile rows only. **The Mac no longer gets
  pushes:** its row stays stored and listed ("Not mobile"); everything still lands in the bell. On a computer the
  app asks the same rule (`push_device_kind`) and shows "Pushes go to mobile devices only" where the switch was — in
  the avatar menu, the More sheet and Settings (one control, `NotificationsControl`) — and the supplement and release
  reminder hints say so too.
- **The Devices card** (Settings → Notifications): this device's switch on top — `NotificationsControl`'s `switch`
  mode, a "This device" row with a Switch like the Morning push's rows (review, 14.12.2026; the avatar menu and the
  More sheet keep the menu line "Turn on notifications") — (with one line, "Pushes arrive on this
  device's lock screen.", when it is on), then **With notifications on**: each device as "iPhone" with "Opened
  09.12.2026 · Not mobile" or "· Signed out" (its login ended, 140's rule) on one line, "This device" on the install's
  own row (first). **Telling a stale row:** the phone in hand is "This device"; another row of the same kind whose
  "Opened" date stopped (it is not opened any more) is an old registration — remove it. `push_devices` answers safe
  fields only: the row's id, kind, a short name built in SQL from fixed words ("Mac · Chrome", never the user agent's
  own text), when it was added and last opened, this-device and signed-in — never the address, the keys or the user
  agent.
- **Remove, with Undo:** a device's 🗑 asks "Remove iPhone (opened 09.12.2026)?" ("It gets no more pushes" only when it
  would have got one; "Turning notifications on there brings it back" only for a mobile device — a computer has no
  switch), then "iPhone removed · Undo" (`confirmDelete`, `useRemovePushDevice`). A removal sets `removed_at`
  (`push_devices_remove`): no push, not listed; the Undo clears it (`push_devices_restore`) — so the keys never travel to
  the browser for an Undo. The trigger keeps a row's own login and last-opened time only when a write changes
  `removed_at` and nothing else; any other write by a browser login is stamped with that login, so a row rewritten and
  flipped in one write follows the writer's login and dies with it (guardian, 09.12.2026). A removed install that opens
  the app is answered "removed" by the save, lets go of its own subscription and says "Removed on another device —
  notifications are off here." once (a computer, which may have removed itself: "Removed from the devices list — no
  pushes here."); every switch on its screen re-reads (one query, `qk.pushDevices.subscription`).
  Only turning notifications on there brings it back (`p_turn_on`). This device's own row has no 🗑 on a phone (the
  switch above turns it off); on a computer, which has no switch, it has one. No audit trigger on `push_subscriptions`
  (068: device bookkeeping), so a removal is not in Activity.
- **The tidy** (`notifications_tidy`, 07:30 UTC daily; a lead decision, 09.12.2026): a row removed more than 30 days ago
  loses its keys but keeps its address and install id, so a returning install is still told "removed" (the tidy never
  deletes a removed row; forgetting the install, or turning notifications on there, does); a row whose login has ended
  and whose device has not opened the app for 30 days goes (never a live one). A removal's Undo works within the hour
  and never on a row whose keys are gone, and `push_live_subscriptions` never answers a row without its keys.
- **One save per install at a time:** the save takes a lock on the account and install first, so two saves at once
  (the app's start and the switch) never both keep a row.
- **The browser has no rights on the table** (owner, 09.12.2026, asked "Remove it in this PR?" about the browser's
  direct permission on the push table: "Yes, remove it (Recommended)"). Before, the browser held select, insert, update
  and delete (Supabase's default of 068's time), so it — and Ask AI's `ask_database`, which runs with the caller's
  rights — could read every row's address and keys, and a direct write skipped every check of 223. Now five functions
  are its only way in: `push_devices` reads; `push_subscription_save`, `push_subscription_forget`,
  `push_devices_remove` and `push_devices_restore` write. Each is SECURITY DEFINER with `search_path ''`, refuses a call
  with no account (28000) or outside the owner lock (42501; `push_devices` answers nothing) and names the caller's
  `user_id` in every statement. The service role keeps its rights (`push-send` reads and prunes). **An installed app
  still on the old build** fails quietly until it updates (it waits for the background or 10 idle minutes): its
  start-up save and its sign-out delete ignore the refusal; turning notifications on there shows the refusal as an
  error.

## Dose notices (223)

> Owner, 09.12.2026, on missed dose notices: "Collapse them to one. And allow to uncollapse. Than arhvive next day".

- **A repeat reminder that really went out as a push re-opens its notice** (a lead decision, 09.12.2026, also for a
  notice the owner had archived): `notify_row` does nothing on an existing
  dedupe key, so a repeat reminder for a dose whose notice the owner had opened came as a push while the bell showed
  nothing unread. `push-send` calls `notify_supplement_reopen` after a dose push at least one device took; it makes the
  notice unread again (`read_at` and `acted_at` cleared) only when the kind goes Now, the dose is still open (not taken,
  not skipped — the settle triggers' own match) and it is the dose's own Oslo day — so the push and the bell agree. A
  claim alone never re-opens (In app, Morning and Weekly get no reminder push; a run whose push no device took puts its
  claim back; with no device at all the claim stays — a lead decision, 09.12.2026). `notify_supplement_due` answers `settled` for a dose taken or skipped between the claim and its call
  (its settle trigger ran before the notice existed): the notice is archived at once and `push-send` pushes nothing.
- **The next-day archive:** `notifications_tidy` (pg_cron `lascis-notifications-tidy`, 07:30 UTC — half an hour after
  the morning push, 068's 07:00 UTC) archives the unread `supplement_due` notices of a past Oslo day (`read_at`, never a
  delete): a Now one (its reminder pushed it), an In app one, and a Morning one the morning push has carried — so a
  Morning dose notice of day D goes on D+1, after D+1's morning push. Only dose notices: every other kind the morning
  push names stays unread until it is opened. One still waiting for its push stays (a Morning one whose push failed goes
  the next morning after a push carried it); **a Weekly one waits for Monday's digest** (a lead decision, 09.12.2026:
  the digest must not lose it). Collapsing a day's missed doses into one row, and opening it up again, is the center's
  screen; nothing stored changes for it.

## Delivery (B3)

- `lascis-notifications-push` (every 15 minutes) calls `push-send` `{trigger: 'notifications'}` only when a `push_now`
  notice waits (`notifications_push_due`). `push-send` claims them (`notifications_claim`: unread, not pushed, made in
  the last 2 days, `FOR UPDATE SKIP LOCKED`, at most 50, stamped `pushed_at`) and sends **one** push: one notice → its
  own title, second line and page (its address carries `notice=<id>`); several → "🔔 3 notifications" with the first
  four, to `/notifications`, with **no ids** (since 09.12.2026: each notice stays unread until it is opened).
- `lascis-notifications-weekly` wakes at 06:00 and 07:00 UTC on Monday and goes on only in the hour that is 08 in Oslo
  (winter or summer time): `{trigger: 'notifications', digest: 'weekly'}` sends the `push_weekly` notices of the last
  8 days as one digest. It is recorded (`weekly_digest`) only once a device took it, or when there is no device (the
  bell has its notices). **A digest no device took** (09.12.2026: before, it was recorded first and its next try was a
  week later, when its notices could have left the 8-day window) has no record and its stamps go back; **Tuesday's**
  morning run (a lead decision, 09.12.2026: Tuesday only) (`retryWeeklyDigest`, the Oslo day after the Monday) claims the Weekly notices made before Monday 08:00
  Oslo that still wait and sends them as the digest — only on Tuesday and only while that week has no digest on record
  (the record query: `kind = 'weekly_digest'`, `due_on` from that Monday). Never another day: a kind switched to Weekly
  mid-week makes no surprise digest on a Thursday, and the Monday job and the retry never split one week in two.
  Whatever is still left waits for the next Monday's digest.
- **A missed morning is made up for** (258, after the database stood still over 07:00 UTC on 29.12.2026): pg_cron starts a
  job once, at its minute. `lascis-morning-catch-up` (06:20, 07:20, 08:20 and 09:20 UTC) runs the night's notice jobs when
  the night was missed (its last one, the connection check, has not finished that Oslo day; after a normal night nothing runs
  again), and asks `push-send` for the morning push while the day has no record of it. The record is the guard, so without one
  nothing is sent (before, a record that failed let the push go): never two mornings a day (`verify-db-missed-mornings`).
- The morning push (068's `lascis-morning-push`) carries the `push_morning` notices of the last 2 days as
  **one line** ("🔔 PlayStation sign-in ends in 7 days, … +1") — no second push. **One per Oslo day** (09.12.2026: a second run on
  the same day could send a second one): it reads the devices first (none readable: nothing is recorded or sent, below),
  then is recorded before it goes, and when `notify_delivery` answers null (the day's `morning_summary` is there
  already) no second morning push goes; the Morning notices that run claimed go back for tomorrow's. A record that fails
  (an error) still lets the push go. A record whose push every device refused is taken back (below).
- **Tags** (what a newer push with the same tag replaces on the lock screen): a notice's push `notice:<id>`, a
  combined Now push `notices:<its first id>`, the morning push `morning:<day>`, the digest `digest:<day>` — a lead
  decision (09.12.2026) that changes the lock screen: Now pushes no longer replace each other (before, every Now push
  shared `notifications`, and the morning push `lascis`), so each stays until it is seen. The supplement reminder keeps
  one tag a day, `supplements:<YYYY-MM-DD>` (Oslo; it shared `supplement-reminder` before): the newest reminder
  replaces the last, and "Kreatin not taken yet (08:00)" never stacks with "2 supplements not taken yet". So the
  newest also lists that day's doses an earlier push named that are still open (review, 14.12.2026: a newer push never
  hides an unseen dose; `earlierOpenDoses`, from `supplement_doses`). Before it
  shows a push, the worker closes the notifications still shown with the same tag (`getNotifications({ tag })`, in
  try/catch: the iPhone may lack it, and then the tag alone). **Unconfirmed on the iPhone**, as `renotify` is: whether
  a same-tag push replaces the last there. The owner's 09.12.2026 screenshot shows three identical "💊 Kreatin 5 g not
  taken yet (17:15)" pushes, all stamped "now", under the old shared tag `supplement-reminder`; they may have come from
  separate subscriptions of one phone (223 keeps one per install), and a tag replaces only within one.
- **217:** the morning run first turns due release reminders into notices, then sends the morning push, then the
  waiting Now notices (one push), so a release reminder still comes with the morning. The supplements run makes each
  claimed dose a `supplement_due` notice and pushes only the doses whose channel is Now (the reminder's own push, with
  its dose link and renotify; the row is stamped pushed so the notifications timer never sends it again). `claude`'s
  report and rollback notices are followed by `{ trigger: 'notifications' }` so they go out at once. Several Now notices
  in a run are still **one push** (212, unchanged: "🔔 3 notifications"); the morning push and Monday's digest are
  recorded as their own notices (`morning_summary`, `weekly_digest`), with their words, as they go. Every text a
  browser or a person wrote passes `noticePlain` (printable only, cut) before it reaches the lock screen: task, training
  and supplement titles, a dose's label, a thing's name. `push-send` has no
  other path: no title, body or address is ever taken from a request, and only the cron secret is accepted.
- When the push services took no push, the stamps go back (`notifications_unclaim`) and the next run tries again; with
  no device at all the stamps stay (the bell has the notice) — the supplement reminder's claim too (a lead decision,
  09.12.2026: before,
  it went back, so with no live phone the same reminder could be claimed again every 15 minutes). A dose push at least one
  device took then re-opens each of its doses' notices (223's `notify_supplement_reopen`, once per dose; a failure is
  logged by its code only); `notify_supplement_due` may answer `settled` (taken before its notice existed), and only
  `push_now` (or an error) is pushed. A notice read in the app before its push is never pushed. The notifications
  path is the cron's only (`x-cron-secret`, `PUSH_CRON_SECRET` from Vault inside the job).
- **Fails closed, and says so** (09.12.2026): when `push_live_subscriptions` can't be read, no push goes, the claimed
  stamps go back (before, it sent to every stored subscription, signed-out devices too), and the run answers **HTTP
  503** with `ok: false` and "the push devices could not be read: nothing sent", so the cron's `net._http_response`
  shows it. The morning push reads the devices **before** its delivery record, and when there are devices but every
  one refused the push (or the send threw), its record is taken back (228's `notify_delivery_undo`: that
  `morning_summary` only, of its own Oslo day) and its Morning notices go back — so no "delivered" morning is kept for a
  push that never went, and a later run that day may send it (review, 14.12.2026; the cron runs once a day, so in
  practice that is a manual run). With no device at all the record stays (the bell has it). A push the service refuses is logged with its **status code only** (`push-send: the push
  service refused a push (503)`), never the endpoint or the keys; a gone one (404/410) is removed, and that is logged
  the same way.
- **The message's format: Declarative Web Push** (22.12.2026; the owner picked it from the integrations check's list —
  the words are the lead's: "More reliable pushes — the new iOS 'Declarative Web Push' format: a notification shows
  even when the app's background code can't start."). Every push leaves `push-send` through one send, which builds
  one message for every device (`pushPayload`): the standard's `web_push: 8030` and `notification` (title, body,
  `navigate` = the app's fixed address plus the push's route, tag, a dose reminder's renotify, and `data` with the
  route and the count), `mutable: true`, and the fields it always carried at the top for a service worker from before
  the format. From iOS 18.4 the iPhone shows the push's own notification when the worker can't run; the worker, when
  it runs, shows none of its own there and only sets the badge. Android and an iPhone before iOS 18.4 hand the
  message to the worker, which shows it as before. Nothing a notification says, when it comes or which page it leads
  to changed. **One thing did change and is not proven harmless: on iOS 18.4 and later the tap is opened by iOS
  itself** from `navigate`, no longer by the worker (next point). The format, its sources, the versions and what could
  not be tested: `docs/iphone-web-integration.md` → Declarative Web Push.
- **Tapping a push** (`public/push-sw.js`): the worker asks only for the windows it controls — this app's — never
  another project's on the shared `lasciviens.github.io` origin (guardian, 09.12.2026: focusing that one would spend
  the tap's permission and its `navigate()` would fail). It focuses the app's window first — while the tap still allows
  it — then navigates it to the push's address; if navigating fails, the window stays in front as it was (never a
  second window). With no app window, a new one opens at the address. The address is always this app's page plus a
  route of the app's own shape (`#/…`, the worker's `ROUTE`); anything else in a push opens Home.
- **Open until the owner has tried it — a tap on iOS 18.4 and later** (22.12.2026): there the iPhone shows a
  declarative push's notification and opens its `navigate` address itself; the worker's tap code above is not asked.
  The address is the same page, and differs from the open app's only after the `#`, so iOS may simply move the open
  app there — or it may load the address fresh, which starts the app again on the right page and drops whatever was
  on screen and not saved. The sources don't say which (the standard lets the browser choose; the iPhone's app shell
  is not open source). If it starts the app again, the format can't be kept with the old tap — `navigate` is required,
  and `mutable` (already sent) doesn't change who opens the tap — so the choice is the owner's: go back to the old
  shape (one line in `pushPayload`; every tap is the worker's again, and a push shows only when the worker can
  start), or keep the more reliable push and accept the fresh start. The phone check is a row in
  `docs/deploy-checklist.md`; the detail is in `docs/iphone-web-integration.md` → Open point.
- iOS: a push reaches only the app installed on the home screen with notifications on; every push shows a visible
  notification; it can arrive minutes late; nothing runs while the app is closed, so the server does all the work
  (`docs/iphone-web-integration.md`). The app's icon carries the unread count (**Badge on the app icon**, below).

## Badge on the app icon (22.12.2026)

The owner picked this option on 22.12.2026 from a list the lead wrote (the words are the lead's, the choice the
owner's): "Unread badge on app icon — The iPhone home-screen icon shows the number of unread notifications (works for
installed web apps)."

The number on the icon is the bell's number: the unread notices of the kinds the app shows (`fetchUnreadCount`'s rows),
at most 9999. It uses the browser's Badging API (`navigator.setAppBadge` / `clearAppBadge`): on the iPhone the app
installed on the home screen, with notifications allowed, iOS 16.4 on. A browser without it does nothing. There is no
setting of its own: it follows **Notifications on this device** (the push switch) and the phone's permission; the
iPhone has its own Badges switch for the app (Settings → Notifications).

- **The app open** — `useAppIconBadge`, called once by the bell with the bell's own query, so nothing is read twice.
  After every read of the count the icon says that number, and 0 takes the badge off. The count is read again every
  5 minutes and when the app comes back to the front (a new notice), and after each write: a notice read, Read all,
  their Undo, a notice opened by its row or by its push (checked by script, not on a device).
- **The app closed** — every push `push-send` sends carries `unread`, counted for the account as the push goes: the
  same rows (unread, the kinds in `NOTICE_KIND_NAMES`, which the registry's block carries into `push-send`). The
  service worker (`public/push-sw.js`) shows the notification first and then sets the badge; it takes only a whole
  number from 0 to 9999 — anything else, or a push without the field, leaves the badge as it is. A count that can't be
  read — or isn't read within 3 seconds — is left out, never guessed, and never stops a push.
- **The declarative format never sets it** — a push could name the icon's number itself (`app_badge`), and iOS would
  show it with none of the worker's code running, also on a signed-out phone. So no push carries that member (a
  builder's decision, 22.12.2026, for the owner's rule "Security > Feature!", 30.10.2026): the count goes as `unread`
  and `notification.data.unread`, which only the worker reads, and the worker sets it under the mark as before. On
  iOS 18.4 on the worker gets the notification the iPhone is about to show: it sets the number without waiting for an
  answer (Safari gives none there) and the iPhone shows the notification. When the worker can't run, the push still
  shows and the number waits for the next push or the app.
- **The mark** — the worker sets the badge only while the signed-in app has left its mark on the device: an empty
  cache named `lasci-app-badge` in Cache Storage, the one store the page and the worker both read
  (`shared/push/appBadge.ts`). The app makes it while notifications are on there, again at every start; turning them
  off deletes it. Without the mark a push shows its notification and leaves the icon alone.
- **Signing out** deletes the mark, then takes the badge off (`clearAccountState`: the menu's and the More sheet's
  sign-out, and a session that ended). Sign-out keeps the browser's push subscription on purpose, so a push may still
  arrive afterwards: it finds no mark and sets no number (guardian, 22.12.2026). Signing in makes the mark again.

Decisions of the builder (22.12.2026), not the owner's — say so if one should change:

- **Notifications off on a device, no badge there.** With the push switch off (also: removed from the devices list, a
  computer that holds no subscription) the app takes the badge off and sets none. Why: no push reaches that device, so
  nothing would keep the number right while the app is closed. Turning the switch on shows the count at once.
- **A count kept from an earlier visit is never put on the icon** (the device copy of the last answers,
  `shared/query/persist.ts`): a push may have set a newer number. The first read of the visit sets it.
- **A repeat dose reminder counts the notices it re-opens.** Its push re-opens an archived dose notice only after a
  device took it (223's `notify_supplement_reopen`), so the count would be one short: `push-send` adds the read
  notices of that push's doses of the reminder's own Oslo day (`dosesReopened`, by the key the database gives a dose's
  notice). If that can't be told, the push carries no count.

**What it can't do.** iOS has no silent push, so with the app closed the number changes only when a push arrives. A
notice that brings no push (its channel is In app, or it waits for the morning push or Monday's digest) is counted with
the next push or when the app is opened; one archived without a push (a dose taken, the next-day archive, read on
another device) stays counted until then. **Not seen on an iPhone yet:** whether the icon shows the number, and that
it clears, has run nowhere real.

**The bell's "notifications on here" read never waits without a limit (22.12.2026, found while measuring the start).** It waited for the service worker to be ready; in a browser where none gets ready that read never ended, and a read that never ends holds back the app's background loading up to its 10 s limit (`whenSettled`). It now waits 2 s (`SUBSCRIBED_WAIT_MS`, `readSubscribedWithin`): after that the state is "not known yet", which the badge leaves alone, and it is read again the moment a worker is ready (`verify-app-badge`).

## Security (what an attacker controlling each input could do)

- **A stolen browser session** can mark notices read or acted (its own rows only), choose channels (bounded to four
  values), and type key dates (bounded dates, a 4-character hint). It cannot write, re-point or delete a notice, call
  `notify_row`, `notify_service_problem`, the claim or the nightly job, or make a follow-event notice (the trigger
  ignores browser writes). The worst is noise in the owner's own bell; there is no link to plant.
- **A forged `media_follow_events` row** (the table the browser can write) makes no notice; a server-made notice shows
  the event's title only as text.
- **A sync function** passes only a service code; the database refuses any other value and builds the dedupe key
  itself.
- **`psn_tokens`' settle trigger (214):** the table is the service role's (140 revoked the browser), so only `psn-api`'s
  own writes fire it; a forged write could at worst read the owner's own PlayStation failure notice early — never write,
  re-point or delete a notice, and never another account's (scoped to the written row's `user_id`, SECURITY INVOKER,
  `search_path ''`).
- **The feed's kinds** only narrow the caller's own rows (SECURITY INVOKER, row level security); an unknown kind matches
  nothing.
- **The push** text and address come from the registry; the thing's name is cut to printable characters (no control,
  bidi or line-break characters) and 60 characters (`noticePushSubject`; the bell shows up to 300), and the address is
  a fixed hash route per kind, never data from a row.
- **The Claude key** is never read or stored; only the owner's dates and an optional 4-character hint.
- **217's producers** (`notifications_release_due`, `notify_supplement_due`, `notify_weekly_report`,
  `notify_ai_rolled_back`) are the service role's only, take codes and ids, check the id is the account's own row and
  build the dedupe key themselves; the report's kind is read from the report, never from the caller. Their tables
  (release reminders, supplement schedules, wishes, the diary) are browser-writable: a forged row can at most name a
  thing in the owner's own bell, as text. The dose settle triggers only archive the owner's own notice of that dose.
- **226's producer** `notify_day_story(p_user, p_story)` is the same shape: SECURITY INVOKER, `search_path ''`, the
  service role only; it reads the story's `day` from the row where `id = p_story and user_id = p_user` and only when it
  is `ready`, and builds the dedupe key itself. `ai_day_stories` is service-written: nothing of the story's text reaches
  the notice.
- **The poster** is a path checked against TMDB's shape twice (SQL and `noticeFromRow`); the address is built on
  TMDB's fixed host (`posterUrl`), never a URL from a row.
- **push-send** lost its browser path (a signed-in browser could make the phone show any text with any link) and its
  free-text cron path; every caller is a timer or `claude` with `{ trigger }` only.
- **The push's format (22.12.2026):**
  - *The address a tap opens* (`navigate`): built in `push-send` from a fixed constant (the app's public address) plus
    the push's own route, which is the registry's (a fixed route per kind) and must match the route pattern — never a
    value from a row, a subscription or a request. The pattern takes only `#/…` in letters, digits, `/ ? & = . _ ~ + -`
    and whole percent-escapes, with no `//`, no `..` and no colon (guardian, 22.12.2026). A push whose route has
    another shape gets no `navigate` at all: it goes in the old shape, to Home — the failed value is never sent on.
    The message is built from the push's named fields only, so nothing a payload carried besides them (`notification`,
    `web_push`, `mutable`, `app_badge`) reaches the push service. The worker builds its own tap address from its scope plus a route of that pattern, and
    reads a `navigate` only when it is exactly its own page (origin and path compared whole): a forged push can open
    a page of this app, never another site or another project on the shared `github.io` origin.
  - *The icon's number*: only the worker sets it, under the sign-in mark; the message never carries `app_badge`, in
    any place a Safari release reads it (inside `notification` up to 18.6, at the top from 26.0), so a signed-out
    device never shows a count. A number a forged message put there would be iOS's to show — sending a push needs the
    server's VAPID key and the device's subscription keys, which the browser cannot read (223).
  - *What the message says*: the same title, body, route, tag and count as before, plus the app's public address.
    Nothing of a device (its endpoint, its keys) is in it.
- **The iPhone calendar notices (221):** the browser can't write the import's tables, call `notify_icloud_held` or its
  settle, or reach the triggers, so it can't make, re-point or archive these notices; Accept and Decline go through the
  `icloud-calendar` function (a strict uuid and an allow-listed word). A row's address carries only the series' uuid,
  checked again in `noticeRoute`. A series' summary and a calendar's name are iCloud's text (invitation spam too):
  cleaned when stored, cut, shown as text, and through `noticePlain` before a push. The readers name `p_user` in every
  query and give another account nothing. At most 10 series notices a day, so a calendar full of invitations can't flood
  the bell.
- **Push devices (223):** a stolen session can no longer touch `push_subscriptions` itself (the revoke, above); through
  the five functions it can save, list, remove, restore or forget only its own account's rows (`auth.uid()`, the owner
  lock, `user_id` in every statement). A row it saves is stamped with its own login, so revoking that login ends the
  row's pushes. The saved address must be a browser push service exactly as `push-send` allows (`https`, the host, a
  path; no port, no user part) and is checked again there before any POST; the keys are base64url of a bounded length;
  the user agent is kept printable and cut to 512 characters, and only the kind and the list's fixed words are read from
  it. `device_kind` decides delivery, not access: a forged "mobile" user agent only sends the owner's own pushes to a
  subscription the attacker could register anyway, and a push still needs `push-send`'s VAPID key; a forged kind of
  device in a save can at most clear the owner's own pre-223 rows of that kind, which each real install saves again.
  The list never answers an address, a key or the user agent. The browser cannot call `push_live_subscriptions`, the
  login check, the dose producers or the tidy.
- **A film or TV notice's panel (21.12.2026):**
  - *A crafted address* (`/notifications?notice=<anything>`, from a link or a forged push): the shell keeps only one
    uuid (`noticeIdFromSearch`), held in memory; the center reads it with the owner's own rights (only the account's own
    rows answer), so a stranger's id opens and reads nothing, and the worst is opening one of the owner's own notices —
    which a tap does anyway. Nothing of it is stored or put in another address.
  - *A changed link row* (`media_follow_events` and `media_release_reminders` are browser-writable: a stolen session can
    change a title's TMDB id or type): the panel then shows another title's public TMDB facts. The id is a whole number
    and the type one of two words (`noticeFromRow`, again in the panel: `isTmdbId`); they only ever choose which public
    TMDB title is read, by the existing read with the browser's own read token.
  - *TMDB's answer* (TMDB itself, or anything between us and it): every field passes `titleFacts` — text is plain
    (control, bidi and private characters out, cut to a length) and shown as React text, never HTML; a picture is a TMDB
    path (`/x.jpg`, the notices' own pattern) on TMDB's fixed image host; numbers and days are ranged; the trailer is a
    key of YouTube's shape on the no-cookie host, loaded only on a tap. **No address from the answer is used**: its
    `link` is ignored, and the one link (TMDB) is built from the title's own checked id and one of three fixed countries
    on `www.themoviedb.org`, opened with `noopener noreferrer`. A country code is never shown unless it is one of the
    three. An answer of another shape breaks only the panel (`ErrorBoundary`); the title popup shows the same
    `TitleWatchFacts` under the same checks.
  - *Names in the feed* (a Shop thing's, a series' summary, a provider's name): `noticeFromRow` keeps them printable
    only — no control, bidi, format or private characters, spaces folded, cut (`noticePlain`; guardian, 21.12.2026).
  - *The panel writes nothing*; its row writes the notice's own read and acted marks (`useReadOpenedNotice`, the
    account's own row) once its list is left, and **Plan** opens the item screen the owner then saves (`usePlanThis`).
    No key is added to the website: TMDB is read with the token the Media pages already carry.
- **The app icon's badge (22.12.2026):**
  - *A push's `unread`* is input to the service worker. Only a holder of the VAPID private key and of a device's
    subscription (both server-only) can send a push at all; the worker still takes nothing but a whole number from 0 to
    9999 and hands it to the badge — never to a text, an address or a window. The worst is a wrong number on the
    owner's own icon.
  - *The count* is read by `push-send` with the service role: every read names the account (the cron's
    `HEVY_USER_ID`, never a value from the request), the kinds are the registry's fixed list, and only a count comes
    back — no rows. The keys of the dose notices a reminder re-opens are built from the claim's own rows, each part
    checked first (a uuid, a day, a time); a dose of another shape builds no key and the push goes without a count.
  - *A stolen browser session* changes the number only as it changes the bell: by reading the account's own notices.
  - *A push after sign-out* (guardian, 22.12.2026): sign-out forgets this install's rows on the server but keeps the
    browser's subscription, so a push already on its way — or one sent with a stolen copy of the keys — still reaches
    the worker. It sets no badge: the worker asks Cache Storage for the app's mark (`lasci-app-badge`), which sign-out
    deletes **before** it clears the badge. The mark is a name only (an empty cache), nothing of the account; no other
    code deletes it or sweeps Cache Storage, and the worker's own caches have other names. Left open: a push the
    worker is handling in the very moment of the sign-out.
  - *A slow database* can't hold a push back: each count read gives up after 3 seconds, and the push goes without
    the count (guardian, 22.12.2026).
  - The count travels inside the encrypted push, to the owner's own devices. A failed count is logged by its error
    code only ("no count" when it has none). No new table, column, function or grant.
- **A stopped connection (248):**
  - *Who can call what:* the browser only `connections_status()`. It takes no argument and answers for the signed-in app
    user alone: a code from a fixed list, a time, a number of days, yes or no — no token, account name, address or error
    text. It is SECURITY DEFINER because the sign-in tables are closed to the browser. `connection_watch`,
    `connections_check` and `connections_settle` are the server's; `connection_checks` has no grant and no policy.
  - *A stolen browser session* can write some of the traces (health points, the shop's items and its restored price
    history, the Google queue, films, the AI switches, a notice's read mark). Each such time is input: one that is no real
    moment (±infinity) or lies ahead of now is no trace at all (guardian, 24.12.2026: a health row stamped `-infinity`
    stopped the check for every account, one stamped 2099 hid a real stop for good), and one account's error stops no
    other's check. What is left: a row stamped with a real, recent time makes a connection look alive for its limit of
    days; one stamped long ago makes a notice too many. Nothing is sent to a service, and no stored address is used.
  - *A row's `service`* is one of the codes the table's check allows; `noticeRoute` puts it in the address only when it is
    one of `NOTICE_WATCHED`'s own, and the page compares `card=` with its own list before it looks for the card.
- **Ask AI** has no tool that writes these tables. Its read-only `ask_database` runs with the owner's own rights, so it
  reads the notification tables as the app does, and `push_subscriptions` refuses it (42501, 223's revoke). It can read
  the device list through `push_devices` (safe fields only); its read-only transaction refuses the four writers; the
  live list, the tidy and the dose functions are not granted to it.

## Checks

`verify-push-format` (22.12.2026) runs the **real** `push-send` on a stand-in database for every kind of push — a Now
push of one notice and of several, Monday's digest, the morning push with its Now push, a dose reminder of one dose
and of several, a push whose count can't be read — and reads each message with the standard's parser (W3C Push API)
and with WebKit's as each Safari release has it (branches 621 to 624), both re-written from the sources: the marker,
`mutable` in both places, the same title, body, tag and page as before, the count in both places, **no `app_badge`
anywhere**, no member and no text that was not in the push before, nothing of a device, the size bound (a 60-dose
reminder goes in the old shape, still sent), a route of another shape (the old shape, to Home: another site, a second
leading slash, `..`, a colon, a broken percent-escape) or no title (the old shape), a payload that itself carried
`notification`, `web_push`, `mutable` or `app_badge` (none of them sent, in the full message and in each fallback), and that every
route the registry builds fits the pattern the worker shares. It runs the **real** `public/push-sw.js`: the same
notification from the declarative part, the old fields and both; the notification Safari hands over (nothing shown by
the worker, same-tag ones closed, the badge set under the mark without waiting for an answer that never comes; signed
out: nothing); and the tap (its own route, a `navigate` only of exactly its own page, anything else Home).
`verify-app-badge` runs the badge rule on the declarative shapes too. **Not checked anywhere:** a real push on a real
iPhone.

`verify-app-badge` (22.12.2026) runs, in node on stand-ins: the page's badge (a count, 0, the 9999 bound, values that
are no count, a browser without the API, a device that refuses); the real `useAppIconBadge` body (set on a count, again
after each read, off at 0, a kept copy left alone, the push switch off or still being read) and that the bell calls it
once with its own query; that every read, Read all, Undo and opening refreshes that query; the mark (made while
notifications are on, deleted when they are off, never throwing); the real `clearAccountState` deleting the mark
before it clears the badge, leaving no mark behind, and that no other code deletes it; `public/push-sw.js` (the
notification first, the count, 0, no field, thirteen values that are no count, no Badging API, a refused badge; with
no mark, or no Cache Storage, the notification shows and the badge is untouched); and the **real** `push-send` on a
stand-in database: `unread` in the Now push, the
morning push, the digest and the dose reminder, its query (the account, unread, the registry's kinds — the same as
`fetchUnreadCount`), the re-opened dose notices (the key and the rule compared with the newest
`notify_supplement_reopen`), the 9999 bound, both reads giving up after 3 seconds, a count that fails, throws, is
not read in time or is no count (the push still goes, without the field), and nothing counted when there is no device. **Not checked anywhere:** a real badge on a real icon.

`verify-notice-media-panel` (21.12.2026) runs `titleFacts` on TMDB's own documented examples (Fight Club's Norwegian
providers and release dates) and on answers of the wrong shape — the basics, the groups (free and with ads as one, each
service once, a bad logo dropped, at most 12), Norway else Turkey else the US (never another country), the prices note,
the cinema status (upcoming, now, ended by a digital release, a Norwegian service or 90 days; type 2 when there is no
type 3; none; unknown) and its words, the newest trailer (official first; a key of YouTube's shape only), the next
episode, the watch page built from the id and a country of the three, the player's address —, `withFocused`'s place,
and the wiring: the landing on `/notifications` hands its id to the center, the center reads it by id (a film or TV
notice stays open, another kind is read at once, an unknown id is let go), the row opens the lazy panel in an
`ErrorBoundary`, closing it reads nothing and an opened row is read by its own hook when its list goes away (not after
its own Archive), one JustWatch credit on screen, the panel and the title popup render the one `TitleWatchFacts` ("Not
streaming in Norway yet" before another country's services, plain labels, one Offers link to TMDB's watch page built from the id), the panel
reads TMDB only through the popup's cached reads, every picture from a checked path, one player (`TrailerFrame`, both
picking by `newestTrailer`) with no other iframe in the app and no 44 px rule. `verify-notifications` checks the routes
(every film or TV kind to `/notifications`, a push's `#/notifications?notice=<id>`) and `noticeFromRow`'s cleaning of
a name and the extra.

`verify-db-notif-fix` (223, PR check with `DEPLOY_TEST_DB_URL`) runs 223 twice on the notification chain and 068/140's
`push_subscriptions` with an iPhone's several live rows (two logins, an older iOS), then 217's own scenarios on it and
its own: the kinds read from user agents (an iPad asking for the desktop site and an Android tablet are mobile), one row
per install (a replaced endpoint, the same login's older rows, pre-223 rows of the same kind of device, never a removed
one), mobile only, the saved address and keys checked, the browser's table rights gone (a read, an insert, an update, a
delete each refused), each writer refusing no account and an account outside the owner lock, another account, the list
without an address, key or user agent, a removal and its Undo (the row keeps its own login), a rewrite flipped in one
write following the writer's login, a removed install told on its next start, `settled` for a dose already taken, the
re-open only after a Now push (never In app, Morning, a taken, skipped or past dose), the next-day archive after the
morning push (a Morning dose notice the same morning, a sign-in warning in the same push left unread, a Weekly one
waiting) and the tidy (keys cleared on a long-removed row that still answers "removed", an ended login's old row
deleted, a live row never).

`verify-notifications` also checks (217, review round): one push per run for several Now notices, the id in a single
notice's push address, the morning push's English title and the owner's lines, every browser text through `noticePlain`, the
morning summary and digest recorded with their words. `verify-db-notification-center` also runs the delivery records
(read, words checked, another account's none, the browser can't write), the morning lines, one wish notice per period
and the feed's paging by time and id. `verify-media-reminders` checks the marks, that the rule is SQL's and the words.
`verify-notifications` also checks (217) that only `push-send` signs a Web Push, that every function calling it sends
only `{ trigger: 'notifications' }`, that the timers call it only with `morning`, `supplements` or `notifications`, that
it reads no title, body or address from a request, the new kinds' words and routes, the poster check, the center's
parts (tabs, type filter, Read all, day groups, swipe with its button) and the day groups. `verify-db-notification-center`
runs 217 twice and its scenarios (the shapes, each producer, the settle triggers, the feed's tabs and posters, the
browser's rights, the archived follow notice). `verify-supplement-doses` runs the real push-send supplements path with
its notices; `verify-claude-function` checks the report and rollback notices.

`verify-notifications` also checks (09.12.2026) that only a single notice's push carries its id and the landing reads
only that one (through `useActOnNotice`), each push's tag, the badge's known kinds, the page cursor kept when a row
leaves, an older build's kept page (never a crash) and the list's `v2` key, the lists following the count, the swipe's
cancel, the collapsed doses (the rule, the kind's count, Archive all through Read all of the kind), the waiting kinds
(one list, each one's archiving path in the SQL, the two writes of `setNoticeActed`, read by the push landing and the
row), runs `public/push-sw.js` in node (the app's window focused then navigated, another project's never focused, no
window → `openWindow`, a failed navigate → no second window, same-tag notifications closed before a push shows), and
runs the **real** `push-send` on a stand-in database, push service and clock: no second morning push when
`notify_delivery` answers null, failing closed with a 503 and the devices read before the morning record, a stand-in
that answers as 223's `push_live_subscriptions`, status-only logs, the 410 prune, the digest recorded only once a
device took it, and its retry on Tuesday only (the record query's filters; not on Monday, mid-week or Sunday; summer
and winter time). `verify-supplement-doses` checks the dose reminder's day tag, the claim kept with no device, the
503, `settled`, and the re-open after a push a device took.

`verify-notifications` also checks (221) the two iPhone calendar kinds' words, routes and push, the row's Accept and
Decline through `useSeriesAnswer`, and that `importRuleInWords` gives the words SQL's mirror is checked against;
`verify-db-icloud-import-notices` runs 221 twice on stand-ins of 220's two tables and its scenarios (the shapes, the first
import's one notice, one per series and the cap of 10, an answer or a removal archives, the readers' scoping, push-send's
claim, held deletes and their settle, the rule in words; PR check with `DEPLOY_TEST_DB_URL`).

`verify-notifications` also checks (21.12.2026) the center by type: the page's `NoticeTypes` (each type with notices,
in the registry's order, its own list), one count per type of exactly its kinds (Unread: `read_at` empty; Archive: set),
the heading’s count, collapse (remembered, cleared at sign-out) and ⚙ sheet rendering the same `NoticeGroupChannels` as
Settings, the first pages read together, the missed doses inside Supplements, the drop-down's type on each row and
Settings' **Notification center** entry.

`verify-notifications` (the registry's words and routes, the row check, the key's end day, the producers — PlayStation's
refusal point too —, push-send's path and the verbatim block, one list for the bell, the page and Shop) and
`verify-db-notifications` (212 and 214 twice each, the shapes, the browser's rights, the follow trigger, the prefs, the key
dates, the 14/7/1 warnings, the service problems — PlayStation's and its settle —, the feed's kinds, the claim and the
timers; PR check with `DEPLOY_TEST_DB_URL`). `verify-shop-suggestions` checks the sheet renders the bell's list.
