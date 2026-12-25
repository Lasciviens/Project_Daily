# Limits, second tries and lost answers

Written 24.12.2026, for the owner's "Continue to make the connections, apis and integrations better and bullet proof"
(24.12.2026). What is below — the numbers, the words, which side is safe — is the builder's and the lead's choice, not
the owner's. Everything was checked with made-up services (`verify-service-limits`, `verify-service-answers`); **no real
service was called**. Strava is left out on the owner's word, 24.12.2026 ("Skip Strava").

**Why.** A service that accepts a connection and then says nothing held our function until the platform stopped it at
150 s: no answer, no log, the lock kept, and the screen waiting. A limit ends the call and says so. But a limit also
cuts off answers to things that *were* done, so each write below says what happens then.

## The two helpers
- **Edge functions: `callService` / `callForJson`** — one source, `src/shared/net/serviceCall.ts`, copied into each
  function by `scripts/sync-service-call.mjs`. The limit covers the body too, and the second try and its pause. Only a
  *read* is tried again: once, 1.5 s after a lost connection or a 5xx, or after a 429's `Retry-After` when that is at
  most 10 s (longer: not waited for, "try again in N minutes"). `until` is the end of the whole run: no call starts
  after it or lasts past it, so a run always gets to save its result. An error names the service and what happened —
  too slow, not reached, busy, a problem on its side, refused the sign-in (or the API key), an answer we can't read —
  never an address, a key or the service's own page. An answer over 20 MB is refused.
- **Browser: `fetchWithin`** (`src/shared/net/fetchWithin.ts`) — the same limit next to the caller's own `signal`.
  Trying again is TanStack Query's job, as before (once). Every `supabase.functions.invoke` gets 160 s in one place
  (`src/integrations/supabase/client.ts`): just past the 150 s a function may run, so it never cuts off one that would
  still have answered; one that is cut there is answered as the function's own failure (a 504 with our sentence), because
  supabase-js would hide it behind "Failed to send a request to the Edge Function". When a refresh fails, the last answer
  stays on screen, as before. No connection at all reads "… could not be reached — try again in a moment".
- **Ask AI's answer: `fetchStarting`** (same file) — only the beginning has a limit (90 s, the photos' upload included).
  How long the answer then takes is ended by the owner's Stop or the function's own time.
- **Redirects.** Every sign-in request (Google, Trakt, Twitch, PlayStation) and every call with a key in a header of its
  own (Hevy, Steam) sets `redirect: 'error'`: a redirect would carry the body or the key along.

## Per service

| Service (where) | One call at most | Tried again | The whole run |
|---|---|---|---|
| Google sign-in (`calendar-*`, `google-tasks-sync`) | renewal, revoke 20 s; code 30 s | renewal and revoke once (Google keeps the refresh token; a second revoke says `invalid_token`); a code never | — |
| Google Tasks (`google-tasks-sync`; the browser's outbox) | 20 s | reads once; writes never by themselves — the outbox | calls end at 120 s; the outbox, in the function and in the browser, leaves off at 60 s and gives the rows not started back |
| Trakt (`trakt-api`) | 30 s; sign-in 30 s | reads once; a write only after a short 429; the sign-in never | calls end at 130 s, counted from the request |
| TMDB (`trakt-api`; browser) | 10 s; browser 15 s | once; browser: TanStack | inside Trakt's |
| MDBList (`trakt-api`) | 20 s | once (its POST only reads) | inside Trakt's |
| Hevy (four functions) | read 15 s, write 40 s, the webhook's read 10 s | reads once; a write only after a short 429; the webhook by its own tries | calls end at 120 s; Import all at 140 s (a big library takes 120–150 s, and a cut one starts from the first page again) |
| Steam (`steam-api`) | 15 s | once (all reads) | store pages stop at 100 s; the rest are "missing", asked for later |
| IGDB, Twitch (`igdb-api`) | 15 s | once (all reads; a new app token ends no other) | calls end at 120 s |
| PlayStation (`psn-api`) | 15 s; sign-in 30 s | reads once; the sign-in never | the list of bought games stops at 100 s and says it is partial |
| ScreenScraper's pictures, manuals and videos (`screenscraper-media`; the browser's queue, `ssImageQueue.ts`) | **silence** only: 30 s without a byte, before the answer begins and between two pieces of a file; the browser 75 s and 40 s | only their "busy", once; the browser's queue three times, as before | a file may take as long as the platform lets the function run |
| News feeds and pictures (`news-proxy`) | 15 s, all redirects included | once | — |
| MET forecast, Open Exchange Rates, Entur (browser) | 15 s | TanStack; Entur never after a 429 | — |
| Open Food Facts (browser) | a code 20 s; a search 30 s for its three tries | as before | — |
| Exercise pictures' list (browser) | 60 s (one 1 MB file) | TanStack | — |

Why these numbers: a read that takes longer than 10–20 s is broken (Trakt's watched shows are a big answer, so 30 s),
and a run of many reads must fit in 150 s; a write
and a sign-in are waited for longer, because cutting one off costs more than waiting.

## When the answer to a write is lost

| Write | Before | Now |
|---|---|---|
| Google Tasks: create | sent again by the outbox: a second task on Google, and the pull brought the first in as a new task here | the row remembers what it sends **before** the POST (`create_sent`); the next try looks for that task on Google and links it, moving it when it was moved here since; the pull leaves it alone meanwhile. Deleted, cancelled or taken off Google here since: the one on Google is deleted, when it was last changed within 2 minutes of the POST; else it may be one the owner typed there, and it comes in with the next pull. A create Google refused (4xx) is not remembered as sent. Not found within 2 minutes of the POST: waited for. The row is written only while this drain's claim on it stands, so two drains never both send |
| Google Tasks: update, complete, delete | sent again: harmless (the same fields; a 404 = gone) | the same |
| Google Tasks: move to another list | the next try got a 404 in the old list and failed for good, holding up the task's later changes | looked for in the new list, not moved again |
| Google Tasks: a new list | "Add" again made a second list of that name | the error says to press Sync now first; the list then shows and the name is refused |
| Trakt: a watch (`history_add`) | sent again: a second play (Trakt doesn't check duplicates) | counted as sent before it goes; the next try reads the title's history and skips it when a play in that minute is there. The look failing, or a history that may not be whole, sends nothing. Any later change of the same film or episode waits until then |
| Trakt: a watch added, unanswered, then deleted here | both dropped unsent: the play came back with the next pull | the removal waits for the add's next try; the play is looked for and removed, and an add Trakt never got is not sent at all. The same for unmarking the whole film (that one went wrong before 24.12.2026 too). Another watch of the film, a rating or the watch list never waits for it |
| Trakt: ratings, watch list, favorites, dropped | sent again: harmless (a set, not a count) | only the last change of an item is sent: an earlier one that waits is dropped |
| Trakt: list items, removals | sent again: harmless | the same |
| Trakt: a change it **refuses** (the account's limit, a value it won't take: 4xx) | the run stopped there, and it was tried for ever | tried again as before, but it stops nothing else: a refused bundle is halved until the change it means stands alone, and the Trakt card names it ("Not taken by Trakt: …") |
| Trakt: a change it **fails on** every time (5xx) | its whole bundle waited with it, for ever | the bundle is tried whole twice, as before; from the third try it goes one by one (more than 12: in 12 parts, and the failing part one by one the next time), so only that change waits, and the card names it. What has not failed twice goes first, so many failing changes never keep a good one waiting for ever. Three 5xx in a row mean Trakt itself is down: the run stops asking (25.12.2026) |
| Trakt: a new note | sent again: maybe a second note | its text is stored before the POST (`trakt_note_text` with no note id); the full comparison reads Trakt's notes first and knows it by that text: linked, brought up to what is written here now, or deleted with the note here |
| Trakt: a new list | pressed again: a second list (never the Queue, which is looked up first) | the error says to look at the lists first |
| Hevy: a new workout, routine, exercise, folder | the error said nothing; saving again made a second one | "It may be saved in Hevy already: press Sync before saving it again" |
| Hevy: an update, a body measurement | saving again is harmless (the whole thing is replaced) | the same |
| Sign-in renewals that swap the refresh token (Trakt, PlayStation) | the new token saved once, for PlayStation without looking whether it was | asked once and waited for longer; the **save** is tried four times; if it can't be saved, a plain error and a log line without the token |

Not closed: a renewal whose answer is lost on the way ends the stored sign-in (the service has swapped the token and we
never saw the new one). Nothing can bring it back; the next call then says, truthfully, to sign in again.

## "Sign in again" only when it is true
Down, busy, too slow, unreadable: said as such, the connection kept, no notice under the bell. "Sign in again" needs the
service's own refusal: Google `invalid_grant`; Trakt 401 or 400 `invalid_grant` on a renewal, 401 on a read;
PlayStation's token answer without a token at a status under 500 and not 429. And two requests that renew one sign-in at
the same moment (the app opens several reads at once): the second is refused with the token the first one used up, so
the stored sign-in is read again before anyone is told, for about 33 s: the other renewal may take its whole 30
(`renewedMeanwhile`). A really dead sign-in is therefore said half a minute later the first time; the next requests on
that running copy of the function say it at once. A wrong client id or secret names the setting instead.

## What counts as an answer
An error page with status 200, an empty body, half a body, a missing list: a failure, and nothing stored changes. Where a
sync deletes what a service no longer lists:
- **Google Tasks lists:** an answer without lists is an error (every account has one), and a list that is missing from it
  is asked about by its own id: only its 404 detaches its tasks. Any other answer about that one list is reported like a
  single task's failure (the run still counts as a good one: Google may answer the same for ever), the list stays, and the
  other lists are read. Before, an error page read as "no lists" would have
  detached every task from Google. A task sent without its status is skipped and reported (it used to reopen a done one).
- **Trakt's mirror:** something that is no list, or a page Trakt counts that comes back empty, stops the sync. What would
  leave here — a title, an episode, a single watch, a rating, a film that would leave Completed and lose its date and its
  plays — is counted per list of Trakt's (`holdBack` in `traktSyncPlan.ts`) and **held back** when that list
  - is **empty** while 3 or more here come from it (the notes' own number),
  - **stopped early**: fewer rows than Trakt's own `X-Pagination-Item-Count`, a count that changed from page to page, or
    no such count and several pages, or exactly a full one (`getList`); a title's history also when it has fewer plays than Trakt's
    watched summary counts (`shortHistories`), or
  - together with the rest takes more than max(10, 10 %) of the library.

  One list held back holds back nothing of another. The Trakt card says how many removals wait for the owner's OK, or
  that Trakt listed none and what is here was kept; **Review** names them and asks; **Keep** is the other answer.
  - **What a yes covers.** The run stores the ids of what waits (`last_result.held[].ids`, at most 2,000 of one list; the
    card gets the numbers only) and a mark of them (`question`). Review sends that mark back. It counts only while it is
    still the question's, only for those ids, and only for what a whole list still lacks in that very run; a show goes whole
    or waits whole. Anything else is judged as if there had been no yes. A cut list is never answered by one, and no yes
    outlives its run: `history_force` is no longer set.
  - **What was asked waits.** Until a yes names it, Trakt lists it again or it is gone here, no later sync takes it away,
    however few are left of it and however full the list is by then (eight ratings gone, one back: the other seven still
    wait). More of the same list joins the question when both together pass the limit; another list is judged on its own.
  - **Keep** (the builder's choice, 24.12.2026) answers for the things the question names: their ids move to
    `last_result.keptHere`, and they stay without counting, without a question and without a limit until Trakt lists them
    again or they are gone here. Nothing goes to Trakt: the sync has never put things back there by itself, only the first
    import does. Anything else taken off Trakt after a Keep goes as on any day. The card says "12 kept here that Trakt
    doesn't have".
  - **Room.** At most 2,000 ids of one list are named by a question, and 2,000 kept. Beyond that nothing is taken away
    either: the others wait without a name (`more`) and are the next question, and what a full Keep list can't hold stays in
    the question.
  - Watches are counted over the whole run and over a whole-history read under way, not ten titles at a time (until then
    ten could go with every ten titles). A question about them gathers over the runs of such a read.
  - The question stays through syncs that find nothing new on Trakt, and after an empty or cut list the next sync reads
    Trakt again by itself, so an outage's question goes away with the outage.
  - A cut list also takes no heart and no note away, and "removes" no play twice. The **first import** goes on after one,
    but looks up every film or show it would send plays of by that title's own history first (`withoutPlaysOnTrakt`):
    nothing here can be lost yet, but a title the list left out would get a second play on Trakt that stays there. Not
    sent: a title whose own history is cut too (the card names it), and the titles past 300 reads (Trakt allows 500 in 5
    minutes) or past a "too many requests". They are kept here (`keptHere`), so no sync takes them for removed, and the card
    says to import again: the next import looks at those first.
  - `last_result.short` names the lists that were not taken as whole, after every sync and import.
- **Hevy:** every list goes through `hevyListAll`, which reads up to the most pages Hevy named on any page; an empty page
  or a 404 before that is an error. Routines and pinned notes are pruned, and the events cursor moves, only after that. A
  whole but empty list while 3 or more are here keeps them, and Sync asks: routines go with an Undo, notes with "This
  can't be undone" (they are Hevy's own; Hevy sends them again if it has them). A note listed in a shape we can't read is
  still listed.
- **IGDB:** a refresh without the times to beat keeps the stored ones; without the games it stores nothing.

What can't be told apart: a *true* empty list (HTTP 200, `[]`) for a kind with one or two items here is followed, as
before. If it was an outage, the next sync brings them back from the service.

## Log
### 25.12.2026 — a file that stops arriving, and one change that fails
Three points of the earlier PRs' "To do later" lists (which ones: the lead's choice; the numbers: the builder's).
- **Silence, never length** (`endWhenSilent` in `ssProxy.ts`, one source for the function and the browser). The function's
  limit used to end when the headers were in, on purpose: a limit on the whole had cut long manuals in the middle. A file
  that stopped halfway then held the function until the platform's 150 s, and one of the browser queue's three places for
  ever. Now a file that is silent breaks off **with an error**, so no browser takes the part for the whole; the queue goes
  on with the next picture and tries that one again as its rules say. The wait counts only while a byte is asked for: a
  paused video, or a slow phone, is no silence.
  - *What a broken or hostile answer can still do:* send one byte every 29 s and hold one run of the function until the
    platform ends it (as before), and one of the queue's three places as long, three times over. It can't choose where a
    request goes (the address is built from the signed ids; one redirect, only to an https screenscraper.fr host), and
    nothing it says is shown or logged.
- **One change Trakt fails on** (`drainOutbox`; the table above). A change goes out at most once in a run. A failed write now
  waits its second before the next one too, so a refused or broken bundle no longer sends two writes within a second.
  - *What a broken or hostile answer can still do:* do the work and answer 500 all the same. A watch is looked for on Trakt
    before it is sent again (as for a lost answer), and everything else is a state, not a count: a second one changes
    nothing. Answering 500 to everything costs three writes per sync instead of one; nothing is lost and nothing here changes.
- An import that stopped early is no failure on the Trakt card: `docs/integrations/trakt.md`, 25.12.2026.
- Cases: `verify-service-answers traktBroken traktStopped pictures`. **Not seen live:** any of it.

### 24.12.2026 — written
The helpers, the limits and everything above. The two reviews of the same day found the sequences that now have their own
cases in `verify-service-answers` ("the second review's sequences"): a page missing in the middle, a note or a watch
changed while its first try waits, a lost create followed by a delete or a move, two workers on one row, films that come
back as nothing, and a question that vanished before it was answered. **Not seen live:** what Trakt's
`X-Pagination-Item-Count` counts on each list (taken to be that list's own rows). If it ever counts something else,
`last_result.short` names that list after every sync, and what Trakt no longer has of it stays here (no yes covers it).
The security review's second pass (also 24.12.2026) found that a change Trakt refuses for good held up every later change
of its film, that a yes covered a number and not the things themselves, that an unanswered create could take the owner's
own task for ours, and (on main too) that a stored Google id was put into an address as it was. Their cases: "the security
review's second pass". The third pass found that a question and a Keep were forgotten as soon as the list held something
again ("the security review's third pass").
