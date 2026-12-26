# Repeat after done, and earlier items while you type

The owner, 26.12.2026: "Moooore functions / Lwts goo!!" — and, of the lead's list, "Repeat after done; to exact match the words might be hard. So when I start to type bring similar cases so I can easily pick that." What the owner picked, in the lead's words: "A task that comes back some time after you last did it, for example 'clean the coffee machine, 4 weeks after the last time'. Today a repeat always follows fixed days, also when you were late."

**How it works below is the lead's and the builder's decision, not the owner's words.** Migration 256; rules in `.claude/rules/tasks.md`.

## Repeat after done

- **The rule stands on the task** (`tasks.after_done_every` 1–99, `after_done_unit` day / week / month). It is not a repeat (`schedule_blocks`): it has no days known ahead, so no series, no End Repeat and no list of next dates.
- **The tick makes the next one, in the database** (`trg_tasks_after_done`), whichever way the task becomes done: a tick on any page (one kept without a connection and sent hours later counts from the moment of the tap), a tick in Google Tasks (counted from Google's time), a linked plan its record closes, plain SQL. The phone gateway only reads tasks; it has no tick. Its day is the day it was done, in Europe/Oslo, plus the interval; a month that is too short ends on its last day. Title, notes, area, priority, labels, list, category, details and its slot (time of day, place, alerts, link, Show As, colour) come along. Not carried over: a deadline, "do it between", Waiting for, the focus, the link to a thing (that is watched, bought or read) and what was true of that one day (a work day's Where / In / Out / Why, a cinema trip's seats and booking).
- **One each:** the next one names the task it came after (`after_done_of`, unique). The same tick again, a late one, or a second tick after a reopen makes no second one.
- **The tick taken back** (reopened, or a done one cancelled) takes the next one away again while nobody has touched it (`after_done_untouched`: still open and exactly as the tick made it, slot and all). Touched, it stays, and the toast says so: "Task reopened · the next one stays on 24.01.2027".
- **Done on** (219) and the late tick's "On Sat 12.12.2026": an untouched next one moves with the new day.
- **It ends** when the open one is deleted or cancelled; Undo of either brings it back. Skipping once is moving its day. Deleting the done one leaves the open one. A done task thrown away in Google Tasks reads cancelled here (071) and leaves the open one too: that is tidying up, no untick.
- **Developer → Activity:** Undo of a tick, of its Undo and of an untick puts back the whole save, the next one included; the rule steps aside there, as 156's does.
- **Never for** a repeat's day, a training session or a project's task: their days come from their plan, and a phase would never end. The rule on such a row does nothing (`after_done_returns`, the browser's `afterDone.comesBack`).
- **Google and Apple:** the next one is an item like any other. When the done one was on Google Tasks it gets a Google Task of its own, also when the tick came from Google (the pull's "don't echo" flag is off for the rule's own writes); its slot is queued for Apple Calendar. Sent by the app right after a tick, else by the timers.
- **The lists:** a task on its day. No query changed (NEVER_HIDES), nothing counts today, the brief and the pushes see it when its day comes, and the repeats' hourly job leaves it alone.

### On the screens

- **Item screen → Repeat → After done** (`AfterDoneRows.tsx`): a number and days / weeks / months, then "Last done 27.12.2026 · Done today, back on 24.01.2027". It takes the length off, so Ends goes and the timeline shows a point. For an item with a length the choice shows, can't be picked and says why. A saved one-off gets the Repeat row for it (Never / After done) while it has no length; it still never turns into a repeat on set days there. Not offered: a project's task, a subtask, a training session, an item linked to a thing, an iPhone event. A length given to such an item elsewhere (on the iPhone) stays, and the next one gets it too. A done one shows "Repeat: Back on 24.01.2027" and changes nothing.
- **Quick add** reads "every 4 weeks after done", "4 weeks after done", "every week after done" and "every other week after done". Beside it, set days and a length stay in the title: the rule has neither. A quick add kept without a connection keeps the rule.
- **The toast:** "Done · back on 24.01.2027", also beside a late tick's button and after Done on. The day is read back from the database.
- **The row** of an open one carries the repeat mark after its title, with "Comes back 4 weeks after done" as its tip: every list, one place (`TaskRowParts.TaskTitle`).
- **A database without 256:** the item is saved and a warning says it won't come back.

## Earlier items while a title is typed

- From three letters on, a new item's title and the quick adds of Home and Work offer up to five earlier items under the field: "Clean the coffee machine / last done 28.11.2026 · ↻ 4 weeks", or "open, 03.01.2027". The search bar's "add …" offers none: its results already list what fits.
- **What fits** is `app_similar_items` (256) over 252's `search_fit`: words in any order, by their beginning; capitals and accents don't matter. Each title once: the open one (its nearest day), else the one done last; no cancelled one and no training session. Best fit first, then the latest; an open one that repeats after done and has exactly these words stands first. The words read from the text ("tomorrow", "17:30") are not looked for.
- **Picking a done one** fills title, area, category, priority, labels, length, list and its after-done rule, never its day or time. What is already typed stays and wins. In a quick add a line says what comes along ("Like last time: Work · High priority · #Kitchen") with **Clear**; it counts while the title is still the picked one's. **Picking an open one** opens it instead of making a second.
- **It only offers.** Enter adds what is typed, Tab goes on, Home and End move in the text; ↓ chooses a line and Enter then takes it (`EarlierField.tsx`: those keys are kept from the list until ↓). The list opens under the Read as line, never over it.
- No connection, a failed read or a database without 256: no list and no message. Nothing is stored: an answer is gone once the words move on, and never in the device copy. An unticked iPhone calendar's items are left out (D8).
- One line, `items/components/QuickAddLine.tsx`, is Home's and Work's quick add.

## Checks

`verify-after-done` (the rules, the parser, the form, a kept quick add, the ways in), `verify-db-after-done` (every migration, 256 twice; every door, the same tick twice and at the same moment, a tick days late, touched and untouched, both Undos, Google's pull, another account, the search), `verify-quick-add`. The browser's day math is compared with the database's for three years of days.
