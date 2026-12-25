# ScreenScraper and ES-DE — integration reference

The durable reference for two integrations of the Games page: **ScreenScraper**
(metadata and artwork for retro games, Games → Fix → Not scraped and ⋯ → Scrape one) and the **ES-DE import**
from the RP6 handheld (the `esde-sync` contract). The feature itself is
described in [`docs/features/games.md`](../features/games.md); the device side
(Termux on the Odin 3) in [`docs/esde-sync.md`](../esde-sync.md).

> **No credentials live in this file, and none ever should.** `devid` /
> `devpassword` / the member password are server-side secrets only. See §3 —
> this is not a formality, the API leaks them if you are careless.

**Where to look:** §16 is the current scraper (rewritten from scratch on
25.09.2026) and the complete API map it was built from. §1–§6 are the API
facts measured first (auth, limits, the credential leak, plain-text errors,
field mapping, system ids). §8–§11 are the ES-DE import: transport, the
measured export, the contract and the order of work. Sections 7 and 12–15
described the first scraper, which is gone; they live in
[`docs/archive/screenscraper-v1.md`](../archive/screenscraper-v1.md). The
numbers are kept so that citations elsewhere (§10, §16 in code, scripts and
the coordination logs) stay valid.

First verified live: **15.09.2026**, against `api.screenscraper.fr/api2`.

---

## 1. What was verified live (not guessed)

Every shape below came from a real call, per this repo's "never add a
speculative external-API field" rule.

| Endpoint | Result | Notes |
|---|---|---|
| `ssuserInfos.php` | **403** → **200** | 403 with dev credentials alone; 200 once the member `ssid`/`sspassword` are sent (see §2) |
| `jeuRecherche.php` | **200**, ~2.3 MB | Fuzzy search by name. Returned 30 candidate games for one query |
| `jeuInfos.php` (match) | **200**, ~208 KB | Exact lookup by ROM filename |
| `jeuInfos.php` (no match) | **404** | ⚠️ **plain text, NOT JSON** — see §4 |
| `systemesListe.php` | **200**, ~4.0 MB | 250 systems, carries the ES-DE/RetroPie folder-name mapping (§6) |

---

## 2. Auth: two credential pairs, both in place

ScreenScraper wants **two** pairs, and they are not interchangeable:

- `devid` + `devpassword` — the *application* identity.
- `ssid` + `sspassword` — the *member account*, which carries the **paid
  membership**. This is the screenscraper.fr website login, NOT the "Password"
  column on the developer page (that one is the devpassword).

Both pairs are set up and verified. They are the four secrets
`SCREENSCRAPER_DEVID` / `SCREENSCRAPER_DEVPASSWORD` / `SCREENSCRAPER_SSID` /
`SCREENSCRAPER_SSPASSWORD` ([`docs/backend/environment.md`](../backend/environment.md)), read by
`screenscraper-sync` and `screenscraper-media`. All four are needed on every
call: with only the dev pair the account is anonymous.

### Anonymous vs premium — measured 15.09.2026

The paid membership hangs off the **member account**, not the dev app. Sending
`ssid` + `sspassword` alongside the dev pair switches it on. Measured on a real
`ssuserInfos.php` call and confirmed again on a real `jeuInfos.php` call:

| | anonymous (dev only) | **premium (member sent)** | change |
|---|---|---|---|
| `niveau` | 0 | **1** | identified |
| `maxthreads` | 1 | **6** | 6× parallelism |
| `maxrequestsperday` | 10 000 | **100 000** | 10× |
| `maxrequestspermin` | 3 072 | **7 168** | 2.3× |
| `maxdownloadspeed` | 128 KB/s | **2 176 KB/s** | **17×** |
| `maxrequestskoperday` | 1 000 | 10 000 | 10× |

The account read **level 10 and 7 threads** when the rewrite measured it on
25.09.2026 (§16.2).

**Watch the shared daily counter.** The quota is per *account*, so scraping done
on the device itself (ES-DE's own scraper) spends from the same 100 000. Read
`requeststoday` at the start of a run and back off rather than assuming a fresh
budget (the rewrite's quota floor does this, §2b).

Earlier dead ends, recorded so nobody retries them: forcing a level via the
documented debug mode (`devdebugpassword` + `forcelevel`) at 0/1/20/30/99
returned identical anonymous limits every time, because `forcelevel` overrides a
*logged-in* user's level and there was no logged-in user. And
`userlevelsListe.php` returns **contribution** ranks (Membre → Contributeur →
Admin), a different axis from the paid membership.

---

## 2b. How to scrape correctly — limits, counters and back-off

Researched against the official API behaviour plus two battle-tested open-source
implementations (Skyscraper, which has shipped for years, and an open RomM issue
covering exactly this). Every number below was either measured live on this
account or cited from those sources.

### Tier ladder (community-documented)

| Tier | Threads | Speed |
|---|---|---|
| Free / unregistered | 1 | 128 Kb/s |
| **Donor (€10 one-time)** | **+5 for life** | — |
| Contributor | 8 | 40 Mb/s |

On 15.09.2026 this account read **6 threads** = 1 base + 5 donor, matching its
panel (`Member donor (1) / Developer`); it read 7 on 25.09.2026. Contributor
tier is earned by contributing data, not bought.

### ⚠️ `requeststoday` is NOT the panel's "Scrapes Today", and NOT a clean counter

The panel showed `Scrapes Today: 30 / 100000` while the API's
`ssuser.requeststoday` read **24 320** at the same moment. Measured directly:

- calling `ssuserInfos.php` repeatedly did **not** move the counter (5 reads,
  4 s apart, all `24330`) — so status reads are free;
- **3 real `jeuInfos` calls moved it by 10**, not by 3.

So `requeststoday` counts something coarser and/or wider than "scrapes this
tool made" — it does not increment 1:1 with our requests, and it does not agree
with the figure the website shows. Treat it as a rough ceiling indicator, never
as our own request count.

### Pacing

- **Skyscraper sleeps ~1.2 s between requests** (`limitTimer.setInterval(1200)`,
  "set a bit above 1.0 as requested by the good folks at ScreenScraper") — its
  own habit: the official page names no pause between requests, only the thread
  and per-minute limits (read 24.12.2026).
- **Never exceed `maxthreads`.** RomM's issue documents
  `maxrequestspermin = threads × 50`; that does not fit this account. The
  formula that does is `1024 × (maxthreads + 1)` (§16.2: 6 threads → 7 168).
  Prefer the reported field over any formula.
- **Track KO (not-found) separately.** `maxrequestskoperday` is its own budget.
  A library full of unmatched files burns it fast — which is why the `._`
  AppleDouble sidecars and the launcher pseudo-systems (§9) must be filtered out
  *before* scraping, not discovered as failures.

**What the current code does** (§16): it does not sleep between requests; it
bounds concurrency instead. `screenscraper-sync` runs at most **3** lookups at
once per call (Many games looks up 10 games per call and saves 5), retries once
after 1.5 s when ScreenScraper says busy, stops at the first refusal (below), and refuses to start when fewer than
**300 requests or 50 misses** are left today — a floor kept for the handheld,
read from `requeststoday` as a rough ceiling. The browser loads proxied images
3 at a time (`ssImageQueue.ts`), retrying after a pause on "busy" and on a file
that stops arriving (40 s without a byte; the proxy's own limit is 30 s — a limit
on silence, never on length; 25.12.2026, `docs/integrations/limits.md`).

### Failure signals to branch on

The API signals via **HTTP status** and a failure body is **plain text, not
JSON** (§4) — and a failed login often comes back as HTTP **200** (§16.2), so
the body has to be read too (`classifyText` in `scraper/ssRules.ts`). Verified
headers carry no rate-limit metadata — no `Retry-After`, no `X-RateLimit-*`.

**The first refusal stops the call** (`STOP_KINDS` in `ssRules.ts`, since 24.12.2026; the lead's reading of the
owner's "Do all that will help"): the day's allowance (430), the misses' own (431), closed (401/423), the login (403)
and **this app's software name blocked (426)**. The requests already out — at most three — may finish; no lookup or
save that had not started is sent. The answer says `stopped: { kind, message }`, and every game nothing was decided
about comes back with `waiting: true` (outcome `error` with the reason, so an app from before this reads it as it
always did). Fix all keeps those games waiting — not failed, not skipped — says the reason, and Resume goes on; Find
and Save by hand say it and leave the games as they were. The marker belongs to one request to the function
(`Call`), never to the module, so the next request starts clean. A 426 is never asked again: "ScreenScraper has
blocked this app's software name, so nothing more was asked. Trying again won't help until ScreenScraper lifts the
block." (`softname=lascisboard`; the media proxy answers 403 for it, which the image queue does not retry). "Busy"
(429) keeps its one retry and stops nothing. An accepted pick keeps its Accept through a refusal and is saved on
Resume. One game says the reason over its form and keeps no "nothing found" from a search that was never answered.
A refusal is read from **plain text only**: an answer that is JSON but broken holds a game's own words ("ferme" in a
synopsis, a game called "Blacklist") and is that one game's error — its status alone counts.

Skyscraper additionally matches these strings, which mean *stop*, not *retry*:

| String | Meaning |
|---|---|
| `Votre quota de scrape est …` | daily quota exhausted |
| `API totalement fermé` | API fully closed |
| `API fermé pour les non membres` / `API closed for non-registered members` | closed to non-members |
| `Le logiciel de scrape utilisé a été blacklisté` | this software is blacklisted |
| `non trouvée` | game not found (normal) |

Skyscraper retries up to **4 times** on ordinary failures but **never** on
blacklist / quota / API-closed / invalid-JSON — those abort the run. Retrying a
quota error just deepens the hole.

### Practical budget

The whole library is well under 10 000 games (§9). **The quota is not the
binding constraint for this library; politeness and the shared counter are.**

---

## 3. ⚠️ Security finding: media URLs embed the credentials in plaintext

This is the single most important finding here.

Every media entry the API returns carries a ready-made URL with credentials
inline — and since the member pair is sent, the URL carries **the account
password too**, not just the dev one:

```
https://neoclone.screenscraper.fr/api2/mediaJeu.php
  ?devid=<DEVID>&devpassword=<DEVPASSWORD>&softname=...
  &ssid=<SSID>&sspassword=<ACCOUNT PASSWORD>&systemeid=1&jeuid=3&media=sstitle(wor)
```

The same is true of `systemesListe`'s `medias[].url`, of
`header.commandRequested` (it echoes the full request URL) and of a hack's
`downloadurl`.

**How the app handles it (§16.4):** no ScreenScraper URL is ever stored,
logged or returned to the browser. Every payload passes through
`stripCredentials`, and every error is scrubbed. A file the owner keeps is
**copied** server-side into Supabase Storage (the image columns —
`primary_cover_url`, `screenshot_url`, `fanart_url` — only ever take a stored
copy); everything else is streamed through the `screenscraper-media` proxy,
which adds the credentials server-side and only serves requests signed per
game.

---

## 4. ⚠️ Error responses are plain text, not JSON

Failure bodies are not JSON. Parsing the response as JSON unconditionally will
throw before the error is ever inspected:

| Condition | HTTP | Body (verbatim) |
|---|---|---|
| ROM not found | `404` | `Erreur : Rom/Iso/Dossier non trouvée !` |
| Bad credentials | `403` | `Erreur de login : Vérifier les identifiants utilisateurs !` |

Branch on the status code **and** the body; only parse JSON when the body is
JSON. The full list of codes is in §16.2. A miss is a normal outcome (an
unmatched ROM): the scraper reports it as "no match" for that lookup and goes
on; it never fails the run and never flags the game.

---

## 5. Field mapping → our schema

Real response keys from `jeuInfos.php` → `response.jeu` (the complete list,
including `themes`, `styles`, `hacks` and the rest, is in §16.2):

```
id, romid, notgame, noms, cloneof, systeme, editeur, developpeur,
joueurs, note, topstaff, rotation, synopsis, classifications, dates,
genres, modes, familles, tips, actions, medias, roms, rom
```

How the current scraper maps them (`toCandidate` in `scraper/ssRules.ts`).
Region and language orders come from "What to save" (`screenscraper_prefs`;
defaults: regions `ss, wor, eu, us, jp`, languages `en, fr, de, es, it, pt`).
Every field has a policy — **fill** (only when empty, the default), **replace**
or **skip**.

| Our column | ScreenScraper source | Shape / gotcha |
|---|---|---|
| `games.title` | `noms[]` | `{region, text}`; picked by the region order (`ss` = their canonical name). Non-games carry a `ZZZ(notgame):` prefix, which is stripped |
| `games.release_year` | `dates[]` | `{region, text}`, text `YYYY` or `YYYY-MM-DD`; the earliest year across all regions |
| `game_platforms.release_date` | `dates[]` | A full date only: the ROM's own region first, then the region order, else the earliest. A year is never padded into a fake day |
| `games.publisher` / `developer` | `editeur.text` / `developpeur.text` | `{id, text}` |
| `games.description` | `synopsis[]` | `{langue, text}`, picked by the language order |
| `games.genres` / `modes` (text[]) | `genres[]` / `modes[]` | Each entry has `noms[{langue,text}]`; `principale: "1"` entries lead |
| `games.series_name` | `familles[]` | **This is the series** ("Sonic"). Often only `fr` exists — falls back to any language |
| `games.players` | `joueurs.text` | A **range string** like `"1-2"`, not an integer |
| `games.age_rating` | `classifications[]` | `{type, text}`; PEGI first, then ESRB, CERO, USK, SS — stored as `"PEGI 12"` |
| `game_platforms.rating` | `note.text` | **Out of 20** (`"17"` = 17/20), stored ×5 on the 0–100 scale |
| `game_platforms.region` / `version_title` / `rom_status` | `rom{…}` | The matched dump's regions and filename tags; `rom_status = 'verified'` only after a hash match |
| `primary_cover_url` / `screenshot_url` / `fanart_url` / `game_platforms.wheel_url` | `medias[]` | `box-2D` / `ss` / `fanart` / `wheel-hd`, and **only a stored copy** — never their URL (§3) |
| `games.ss_jeu_id` | `jeu.id` | The match marker (+ `ss_scraped_at`). **Never** `external_source`/`external_ref` — those belong to the ES-DE sync (§16.6) |

**Scores never touch `games.rating`.** `games.rating` is `numeric(3,1)` 0–10
and is the **user's own** score; nothing external ever writes it. Every
provider score goes to `game_platforms.rating`, `numeric(4,1)` 0–100: ES-DE's
0–1 decimal ×100 (§10), ScreenScraper's /20 ×5. One column, one scale.

### Media types

The first sample carried 26 types:

```
bezel-16-9, box-2D, box-2D-back, box-2D-side, box-3D, box-texture,
fanart, manuel, mixrbv1, mixrbv2, pictocouleur, pictoliste,
pictomonochrome, screenmarquee, screenmarqueesmall, ss, sstitle,
steamgrid, support-2D, support-texture, themehs, video,
video-normalized, wheel-carbon, wheel-hd, wheel-steel
```

`mediasJeuListe` lists 50 (§16.2); the app's catalogue with each type's default
mode is `scraper/ssMediaCatalog.ts`. Each entry:
`{type, parent, url, region, crc, md5, sha1, size, format}`.

### The `rom` block — exact-match keys

`jeu.rom` carries `romfilename`, `romcrc`, `rommd5`, `romsha1`, `romsize`,
`romregions`, plus flags (`beta`, `demo`, `proto`, `hack`, `unl`, `alt`, `best`).
**Hash matching is far more reliable than filename matching**; the current
search sends hashes, filename, size and serial when it has them (§16.2). Since
24.12.2026 the Odin sends the hashes of its files, so Fix all has them too, and what proves a hash match is stricter
(§16.8).

---

## 6. ES-DE folder → ScreenScraper system id

`systemesListe.php` solves this. Each of the 250 systems carries:

```json
"noms": {
  "nom_eu": "Megadrive",
  "nom_us": "Genesis",
  "nom_recalbox": "megadrive",
  "nom_retropie": "genesis,megadrive",   ← comma-separated aliases
  "nom_launchbox": "Sega Genesis",
  "noms_commun": "Sega Megadrive,Sega Genesis,..."
}
```

**ES-DE uses the RetroPie folder-naming convention**, so `nom_retropie` is the
main join key: an ES-DE `roms/megadrive/` folder → `systemeid=1`. Also on each
system: `extensions` (`"gen,md,smd,bin,sg"`) and `romtype`.

**How it is stored:** the list is cached in `screenscraper_systems` (migration
094), filled by `screenscraper-sync`'s `refresh_systems` action (a 4 MB answer —
re-fetch rarely). Each row's aliases are `nom_retropie` plus every other name
(eu, us, jp, common, recalbox, launchbox), also in a punctuation-free form,
because some ES-DE folders (`n3ds`) are not in their RetroPie field. Several
systems claim the same alias (`snes`: 4 Super Nintendo and 202 "Super Mario
World Hacks"), so **the lowest id wins** — a last-write-wins map once sent 604
games to a ROM-hack database.

---

## 7. Open decisions (moved)

The first version's decision list moved to
[the archive](../archive/screenscraper-v1.md). The one decision still in force
— provider scores never write `games.rating` — is in §5.

---

## 8. ES-DE transport — decision and rationale

**One path for the first import and every later push.** A script on the RP6
(Termux) reads the gamelist files, sends only what changed, and is triggered by
hand (a Termux widget), never on a schedule. The one-time full import was the
same code path with more rows (§11).

**Why a device-side push, not a cloud-side pull:** Supabase's `pg_cron` can only
reach things that are already on the internet. The RP6 is behind home NAT with
no stable address, so a cron job can never "go get" the file. The device has to
initiate. This is the pattern `phone-gateway` already uses (device holds a
secret, POSTs to an edge function, the function acts as the single user with
the service role) — reused, with its own door (§10).

**Syncthing vs KDE Connect vs Termux script:**

| Option | Verdict |
|---|---|
| **KDE Connect** | ✗ Not suited. It is a phone↔desktop pairing tool (notifications, clipboard, ad-hoc file send). It has no unattended folder-sync daemon, so nothing would happen unless the file was pushed by hand every time |
| **Syncthing** | ~ Works, but solves the wrong half. It would keep `gamelist.xml` mirrored to a Mac continuously, but still needs a *second* step to get the data into Supabase, and the Mac has to be on. It adds a moving part without removing one |
| **Termux script → edge function** | ✓ **Chosen.** One hop, no intermediate device, no always-on node. The script parses the XML on-device, diffs against stored fingerprints, and POSTs only changes. Matches `phone-gateway`'s security model |

**Incremental strategy (the "only updates, not everything" requirement):** a
per-game fingerprint is stored on the device after each acknowledged push, and
only rows whose fingerprint changed are sent. The server side stays a plain
idempotent upsert keyed on `(system, rom path)`, so a full re-push is always
safe if the local state is ever lost.

**History.** The device-side push started as Codex task C7 (done 16.09.2026,
PR #440); Claude wrote the receiving functions, the migrations and this
contract. Who may change which file now follows the two-AI rules in
`AGENTS.md`. Install, update and troubleshooting:
[`docs/esde-sync.md`](../esde-sync.md).

---

## 9. The real ES-DE export — measured 15.09.2026

Run against the owner's actual export (`ES-DE Copy`, ES-DE **3.4.1-58 (r51)**,
Android app on an Adreno 740 device). **Self-check passed** — `<path>` count
equals `<game>` count in every file, so every number below is measured, not
estimated.

**1.3 MB total.** 33 files; 26 `gamelist.xml` (24 live + 2 stale CLEANUP
snapshots) totalling 1.2 MB. `downloaded_media` was not copied for this
measurement. Only `gamelists/` plus two config files were in scope.

### 1150 games across 24 systems

| system | games | | system | games |
|---|---|---|---|---|
| nes | 277 | | fbneo | 12 |
| snes | 239 | | n3ds | 6 |
| genesis | 182 | | saturn | 6 |
| switch | 125 | | dreamcast | 3 |
| n64 | 91 | | segacd | 2 |
| psp | 57 | | steam | 2 |
| gc | 47 | | wiiu | 2 |
| ps2 | 39 | | xbox360 | 2 |
| gba | 22 | | androidapps | 1 |
| nds | 18 | | emulators | 1 |
| psx | 14 | | snesna | 1 |
| | | | wii | 1 |
| | | | androidgames | 0 |

**Not everything here is a scrapeable ROM.** `androidapps` (a real entry is
`./Settings.app` — the Android Settings app), `androidgames`, `emulators` and
`steam` are launcher shortcuts. They will never match on ScreenScraper and must
be excluded up front so they do not burn the separate KO quota (§2b).

**Real scrape budget: 1125 games.** 1150 minus 4 launcher-shortcut entries minus
21 AppleDouble sidecars (below).

`<folder>` elements also exist alongside `<game>` in some lists (switch 7,
genesis 3, n3ds 3, nes/snes/wiiu 1 each). They are directory entries carrying
their own metadata, **not games** — counted separately above and ignored by the
importer.

### `<game>` fields ES-DE actually writes — measured fill rates over all 1150

| Field | Fill | Notes |
|---|---|---|
| `path` | **100 %** | **The join key.** Relative, `./`-prefixed, e.g. `./Burnout 3 - Takedown .chd` |
| `name` | **100 %** | Display name, already cleaned by the scraper |
| `desc` | 98 % | Long synopsis |
| `developer` | 98 % | plain string |
| `publisher` | 98 % | plain string |
| `players` | 98 % | range string: `1`, `1-2`, `1-4` |
| `releasedate` | 98 % | `YYYYMMDDTHHMMSS`, e.g. `19991014T000000` — **no timezone** |
| `genre` | 98 % | **comma-separated inside ONE string**, e.g. `Racing, Driving` |
| `rating` | 97 % | **0–1 decimal** (`0.9`, `1`) — not 0–5, not 0–10 |
| `playcount` | 8 % (94) | integer — times launched |
| `lastplayed` | 8 % (88) | `YYYYMMDDTHHMMSS`, e.g. `20260519T210643` |
| `playtime` | 7 % (85) | **integer SECONDS** (`17`, `29`, `2814`) |
| `favorite` | 1 % (12) | `true` |
| `hidden` | 5 | `true` — ES-DE curation flag |
| `broken` | 3 | `true` |
| `nogamecount` | 3 | `true` |
| `nomultiscrape` | 3 | `true` |
| `hidemetadata` | 2 | `true` |

The 97–98 % band is one consistent set: those are the games ES-DE has already
scraped. The ~2 % gap is the same unscraped games in every column, not a
per-field quality issue — which is exactly the set ScreenScraper should fill.

**`altemulator` does NOT appear in this export.** An earlier draft listed it
from a mis-parsed sample; the verified run shows 18 distinct `<game>` child
elements and `altemulator` is not among them.

**`playtime` is the find.** `games` already had `esde_playcount` /
`esde_last_played` / `esde_playtime_seconds` columns; all three map directly and
`playtime` is already in seconds.

Play stats are sparse by nature — only games actually launched carry them
(7–8 % here). Absence means "never played", not a sync failure. **No play-stat
column may be `NOT NULL`;** the metadata columns are 98 %-filled but the 2 % gap
is real, so those cannot be `NOT NULL` either. `path` and `name` are the only
two fields the data supports making required.

### Two traps in real `path` values

1. **macOS AppleDouble sidecars — 21 found.** Entries like
   `./._Legend of Zelda, The - Ocarina of Time (USA).z64`. The `._` prefix is a
   macOS resource-fork sidecar created when the folder was copied to the Mac,
   **not a real ROM**. Filter them out or they get scraped, fail, and burn KO
   quota.
2. **Extension-less paths** exist (folder-based games). Matching logic that
   assumes an extension will mishandle them.

### Stale snapshots

ES-DE keeps dated copies under `gamelists/CLEANUP/<timestamp>/<system>/`. Real
files, stale data. The inspector excludes them from the aggregate and reports
the count separately — an early run sampled one by accident and reported a
5-game n64.

### Other files

- **`custom_systems/es_systems.xml`** (42 KB, 25 `<system>`, every field 100 %
  filled) — `name`, `fullname`, `path`, `extension`, `platform`, `theme` per
  system. `platform` is a natural bridge to ScreenScraper's system ids (§6);
  `extension` says which files are even candidate ROMs.
- **`custom_systems/es_find_rules.xml`** (55 entries) — emulator discovery. Not
  useful to us.
- **`settings/es_settings.xml`** (9 KB) — 103 `<bool>`, 53 `<string>`, 17
  `<int>`. App preferences; nothing we need.
- **`collections/custom-mario.cfg`, `custom-pokemon.cfg`** — both **empty**, so
  there was no custom-collection data to import.

### Running the inspector

```
node scripts/inspect-esde-export.mjs        # native macOS folder picker
node scripts/inspect-esde-export.mjs /path/to/ES-DE
```

`--deep` also descends into media/theme folders, `--full` prints longer samples.
READ-ONLY, uploads nothing. Paste the OUTPUT, never the files.

---

## 10. The ES-DE import contract — `esde-sync` (`import_esde_games`)

**This section is the contract** between the device-side sync
(`scripts/esde-sync/`, the Odin 3's Termux program since 21.12.2026 —
[`docs/esde-sync.md`](../esde-sync.md)) and the `esde-sync` edge function.
Neither side may assume anything it does not state. Everything here is derived
from the measured export in §9, not from what ES-DE could theoretically emit.
Pure rules are verified by `scripts/verify-esde-import-rules.cjs` (77
assertions, 21.12.2026), whose source `src/features/games/api/esdeImportRules.ts`
is hand-mirrored into the function; the handler itself by
`scripts/verify-esde-sync-edge.cjs` against a fake database.

### Endpoint

```
POST https://<project>.supabase.co/functions/v1/esde-sync
Content-Type: application/json
x-esde-secret: <ESDE_SYNC_SECRET>
```

**Its own function and its own secret, not an action on `phone-gateway`.** It
reuses the `phone-gateway` *pattern* — the device holds a static revocable
secret, POSTs to an edge function, and the function resolves the single user
(`HEVY_USER_ID`) server-side with the service role, which never leaves the
server. But `phone-gateway` is the *iPhone's* door and carries the iPhone's
secret. The handheld is a different physical device with a different lifecycle:
revoking one must never revoke the other. JWT verification is off for this
function (`supabase/config.toml`); it checks its own secret. `ESDE_SYNC_SECRET`
and `HEVY_USER_ID` are read from the Edge Function secrets.

The same secret also opens the two companion endpoints the widgets use:
`esde-media-sync` (inventory, optimized covers, guarded variant deletion —
migration 094) and `esde-content-sync` (source XML and original images —
migration 100). Both were retired on 21.12.2026 (no device uploads any more); their history is in [`docs/archive/rp6-termux-widgets.md`](../archive/rp6-termux-widgets.md).

### Request

```json
{
  "action": "import_esde_games",
  "timezone": "Europe/Oslo",
  "batch": 1,
  "batches": 8,
  "games": [ … ]
}
```

| Field | Required | Notes |
|---|---|---|
| `action` | no | `import_esde_games` (the default). The other three actions — `inventory`, `play_queue`, `report_run` — are under "The other actions" below; any other value is a 400 |
| `timezone` | no | IANA zone the device's timestamps are in. Defaults to `Europe/Oslo`. Resolved DST-safely server-side, the same two-pass technique `phone-gateway`'s `import_body_composition` uses; an unknown zone rejects the batch |
| `batch`, `batches` | no | purely informational, echoed back so a partial run is legible in the device's own log. They carry **no server state** — see "Batching" below |
| `games` | yes | 1–150 entries |

### One `games` entry — exactly the fields §9 measured

```json
{
  "system": "genesis",
  "path": "./Sonic the Hedgehog 3 (USA).md",
  "name": "Sonic the Hedgehog 3",
  "desc": "Yet again Sonic and friends find themselves…",
  "developer": "Sonic Team",
  "publisher": "SEGA",
  "genre": "Platform, Action",
  "players": "1-2",
  "releasedate": "19940202T000000",
  "rating": 0.9,
  "playcount": 4,
  "playtime": 2814,
  "lastplayed": "20260519T210643",
  "hidden": false,
  "broken": false,
  "favorite": true,
  "rom_hashes": { "size": 749652, "crc32": "50abc90a", "md5": "…32 hex…", "sha1": "…40 hex…",
                  "content_size": 1048576, "content_crc32": "7b905383" }
}
```

`rom_hashes` (since 24.12.2026, migration 247) is optional: the size and hashes of the file as it lies on the card,
and — only for a ZIP that holds one file — that file's size and CRC32 as the ZIP lists them. Checked to the letter:
whole sizes of zero or more, lower-case hex of the exact length, `content_size` and `content_crc32` both or neither,
no other key; anything else refuses the batch like every other bad value. The one other value is the text `"clear"`:
the stored hashes are no longer the file's (it was replaced) and go. Absent = the stored ones stay. The device
sends them on their own, after the play figures: an entry with only `system`, `path`, `name` and `rom_hashes` writes
that one column of a file the board has (no sync time, no roll-up, no status), and is counted `skipped` for a file it
does not have — it never makes a game. The device sends none to a board whose `inventory` does not say
`rom_hashes: true`, so an older function never gets them; an older device program simply never sends any.

`favorite` (since 21.12.2026, migration 240) is the one field the device sends
as an explicit boolean: ES-DE writes `<favorite>` only when it is true, so a
missing tag *is* "not a favorite". Absent from a request = not reported, and the
stored flag stays as it is.

`system` (the folder name), `path` and `name` are **required** — the only three
fields §9 measured at 100 % (`system` is the folder the file was read from).
Every other field is omitted when ES-DE did not write it; **do not send `null`,
an empty string or a zero for a missing value** — absent and zero are different
facts, especially for `playcount`/`playtime`. ES-DE's own all-zero timestamp
reads as absent.

**Send ES-DE's values verbatim.** Do not reformat the timestamps, do not split
`genre` on the comma, do not rescale `rating`, do not resolve `path` to an
absolute path. Every one of those conversions is the server's job, and doing it
twice is how the two sides drift apart.

### A new file of a game the library already has (24.12.2026)

Owner, 23.12.2026: "If there is a duplicate it should match and merge with the one comes from Odin syncs" — and, to
the lead's question about the same game twice on one platform, "List, then one button" (the sync stops creating new
copies; the ones that exist are merged from Advanced → Duplicates, `docs/features/games.md`).

Before `import_esde_games` makes a game for a file it has not seen (no variant with that `system` + `path`), it looks
among the account's own games for the same game:

- **the same title** — the app's `normalizeTitle` (region tags and brackets dropped, case, accents, `&`, a leading
  article), written once in `src/features/games/api/esdeTitleMatch.ts` and GENERATED into the function
  (`scripts/sync-esde-title-shared.mjs`; `scripts/verify-esde-title-match.cjs` runs every case against both copies);
- **the same system** — one of the game's variants has that ES-DE folder (`esde_system`), or carries that name
  (`system`), compared as lower-case letters and digits. A copy named "Super Nintendo" with no ES-DE folder is NOT
  "snes" for the sync; the Duplicates list, which knows the platforms' names, lists that pair;
- **a retro game that is not hidden.** A Steam or PlayStation row, a hidden game, a game with no variant and another
  account's game never match. A title that normalizes to nothing never matches: only a tag, a letter the rule
  cannot fold to a–z (ゼルダ, ø — dropping them made two Japanese titles both read "iii"), or over 300 characters;
- **not a hack or the like** — a title whose bracket tags name a hack, homebrew, aftermarket, pirate, unlicensed
  ("Unl"), prototype ("Proto"), beta, demo or sample never matches, as the new file or as the game in the library
  (the lead's decision, 24.12.2026). Region, revision, disc and translation tags keep matching.

| Found | What the sync does |
|---|---|
| exactly one, with no file of the Odin's on that system yet | the file becomes one more **variant** of that game (never its primary one). The game itself gets only what an updated game gets: the play-figure roll-up, favorite, the sync time and the Backlog → Playing move after 30 minutes. Its title, texts, pictures, status and rating are not written |
| exactly one, which has a file of the Odin's already | a new game: two files the Odin sent stay two games (owner, 25.12.2026: "If Odin has sent duplicate it should stay as duplicate and do not merge it.") |
| none | a new game, as before. Two new files of one title **in the same batch** are two games (since 25.12.2026) |
| several | a new game, as before — the copies are in Fix → Duplicates and the owner decides |

The device's title only **chooses** which of the account's own games receives the variant: it is never written to a
game that exists, and every read is scoped to the configured account. The answer keeps `created` as the number of
files not seen before (the device checks `created + updated + skipped` against what it sent) and adds `new_games`
(games made) and `attached` (files that became a variant of a game). No device change is needed.

### The other actions (21.12.2026)

Same endpoint, secret and owner; all answer `{"status":"ok", …}` or an error.

| `action` | Request | Answer | Used for |
|---|---|---|---|
| `inventory` | `{"page": 0}` (0–9999) | `{"variants":[{"esde_system","esde_path"}], "more": bool, "rom_hashes": true}` — 500 per page; the last says that an entry may carry file hashes | Which games the board already has, so the device sends new games in full and known games' play figures only |
| `play_queue` | — | `{"games":[{"system","path","title","order"}], "skipped": n}` — `order` is the place in the queue (1 = next), in the board's own queue order; hidden games and games without an ES-DE variant are left out (`skipped`) | The ES-DE collection `custom-Play Queue.cfg` |
| `report_run` | `{"run":{started_at, finished_at, trigger, status, games_on_card, created, updated, queue_games, failures_since_last_ok, error, health, script_version}}` — every field checked (ranges, ISO times, health an object ≤ 16 KB) | `{"duplicate": bool, "pruned": bool}`; a run sent twice is stored once; runs older than 180 days and past the newest 2,000 are removed. **`409 {"status":"error","error":"too_many_runs"}`** when the account already has 100 runs from the last 24 hours (server clock): nothing is stored, and retrying will not help — the device reports it as a plain failure and does not retry | The run log `esde_sync_runs` ("Last synced") |

Play sessions are not an action: the database writes them itself when an
`import_esde_games` update raises a variant's play time or launch count over
the sync's own baseline (`game_play_sessions` and `esde_play_baseline`,
migration 240; an edit of the figures in the app records nothing). Every action
answers a database failure with `500 {"status":"server_error","error":"<stage>"}`
— a short code, never the database's text.

### What the device must NOT send

All four are measured facts from §9, not defensive guesses:

1. **`androidapps`, `androidgames`, `emulators`, `steam`** — launcher
   shortcuts, not ROMs (a real entry is `./Settings.app`).
2. **Any path whose basename starts with `._`** — macOS AppleDouble sidecars.
3. **`<folder>` elements** — directory entries that carry their own metadata
   and are not games.
4. **Anything under `gamelists/CLEANUP/`** — ES-DE's own dated backups. Real
   files, stale data.

The device script adds its own filters on top (ROMs missing from disk,
standalone Switch DLC/update packages); see
[`docs/esde-sync.md`](../esde-sync.md#one-sync-step-by-step). On the
measured export the real payload was **1125 games**.

### Batching

Batches are **independent and idempotent**. There is no run id, no server-side
assembly, and no ordering requirement: the server upserts whatever arrives and
answers for that request alone. A failed batch is retried by re-sending it
unchanged; a full re-push is always safe. That is deliberate — it removes the
entire class of "half a sync is stuck in the database" failure. The run log
`esde_sync_runs` (migration 240) is not part of a batch: the device sends one
`report_run` after the batches, and it only records what happened.

Cap a request at **150 games**, so 1125 games are 8 requests. One
`(system, path)` may appear only once per batch.

### Response

```json
{ "status": "ok", "batch": 1, "received": 150,
  "created": 148, "updated": 2, "skipped": 0, "flagged": 1, "ignored_last_played": 0 }
```

- `skipped` — entries the server itself declined (`hidden: true`, or only the hashes of a file it does not have).
- `flagged` — written entries with `broken: true` (they are also counted in
  `created` or `updated`).
- `ignored_last_played` — entries whose `lastplayed` was more than a day ahead
  of the server's clock: written without it (a crafted date never becomes the
  game's last play).
- `400 { "status": "validation_error", "errors": { "3": "path is required" } }`
  — keyed by the entry's index in `games` (or `timezone` / `games` for a
  batch-level problem). **Nothing is written**; the whole batch is rejected, so a
  fixed-and-resent batch cannot double-apply. Besides the required fields, an
  entry is refused when `favorite` is not a boolean, `rom_hashes` is not exactly its shape, a text field is not text or
  is longer than its limit (`system` 64 characters, `path` 1,024; `name`,
  `developer`, `publisher`, `genre`, `players` 500; `desc` 20,000 — the device
  cuts text to these and skips a game whose system or path is longer), `playcount` is over 100,000 or `playtime` over
  2,147,483,647.
- `401` — wrong or missing `x-esde-secret`. `503` — `HEVY_USER_ID` not set.
- `500 { "status": "server_error", "error": "<stage>" }` — retry the same
  batch. `error` is a short stage code (`existing_lookup`, `games_insert`,
  `game_platforms_insert`, `game_platforms_update`, `rollup_read`,
  `games_rollup`, `unexpected`); the database's own words go only to the
  function's log. If the `game_platforms` insert fails after the `games` rows
  went in, the server deletes those `games` rows again before answering, so the
  re-sent batch creates each game once (the lookup finds a game by its variant,
  not by its title).

### What the server does with each field

**Create** (no row for the key yet) — one `games` row plus one `game_platforms`
row:

| Incoming | Lands as |
|---|---|
| `system` | `game_platforms.esde_system` (the key) **and** `game_platforms.system` — after that the display value is the user's to rename |
| `path` | `game_platforms.esde_path` (the key) |
| `name` | `games.title` |
| `desc` | `games.description` |
| `developer`, `publisher` | same-named `games` columns |
| `genre` | split on `,`, trimmed → `games.genres text[]` |
| `players` | `games.players` verbatim (it is a range string, `1-2`) |
| `releasedate` | year → `games.release_year`; full date → `game_platforms.release_date` |
| `rating` (0–1) | `game_platforms.rating` **×100**. Never `games.rating` (§5) |
| `playcount`, `playtime`, `lastplayed` | `game_platforms.esde_*` and the same values on `games.esde_*`; 30 minutes or more of `playtime` also sets `games.play_status = 'playing'` (see Backlog → Playing) |
| `favorite` | `game_platforms.esde_favorite`, and the same value on `games.esde_favorite` (a new game's only variant is its roll-up); absent = null (never reported) |
| `rom_hashes` | `game_platforms.esde_rom_hashes` (jsonb, checked again by the table; `"clear"` → null); nowhere on `games`, and no list reads it |
| `broken: true` | `needs_review = true` on both rows |
| `hidden: true` | entry skipped entirely |
| — | `external_source = 'esde'` on both rows, `synced_at = now()`, `is_primary_variant = true` (a new game's only variant is its primary) |

**Update** (the key exists) — **play statistics and the favorite flag only**,
plus `needs_review = true` for `broken: true`, and **only the ones the entry
sent**: a `playcount`, `playtime`, `lastplayed` or `favorite` that is absent
leaves the stored value as it is (never blanks it). Then the game's roll-up
(below) and `games.esde_favorite` (any variant true → true, every reported one
false → false, none reported → null). Metadata is a create-time fact:
re-writing title/description/genres on every push would silently undo the
user's own curation (the same shape as the Hevy body-measurement overwrite
incident). `--full` resends metadata but does not make the server overwrite it.

**Timestamps.** `YYYYMMDDTHHMMSS` with no offset — ES-DE writes local wall-clock
time. Resolved through the request's `timezone`, never a hardcoded offset.

**Play-statistic roll-up.** ES-DE reports per (system, file) — per variant —
while `games.esde_playcount` / `esde_playtime_seconds` / `esde_last_played`
describe the whole game. On every update the server **sums** play count and
play time and takes the **latest** last-played across the game's variants (null
when no variant reported anything — "never launched" is not "0 launches").
Summing is the only rule that cannot discard a real play session. This matters
for games merged in Games → Fix → Duplicates (migration 131 moves the
other copy's variants over); a single-variant game's roll-up is just its own row.

**Backlog → Playing.** When a game's play time reaches **30 minutes** and its
status is `backlog`, the server sets it to `playing` — on create (a new game
arriving with half an hour already played; lead decision 21.12.2026, from the
owner's answer to "When you play a game that is in Backlog, should Lasci's
Board move it to Playing automatically?": "Yes, move it (Recommended)") and on every update
(the rolled-up play time). Only from `backlog`: `completed`, `dropped` and
`wishlist` are statements the user made. The rule is `shouldAutoMarkPlaying` in
`gameStats.ts`, hand-mirrored into the function.

**Not written:** the source-neutral play columns from migration 096
(`play_seconds` / `play_count` / `last_played_at`). The page reads the live
`esde_*` columns for retro rows (`playStatsOf` in `gameStats.ts`); the gap is
tracked in [`test-game-known-issues.md`](test-game-known-issues.md).

**Matching.** The upsert target is the partial unique index migration 093
creates: `(user_id, esde_system, esde_path)`. **One ES-DE entry always becomes
one game row.** The server never merges two entries into one game by title
similarity — a title appearing on two systems is a real, intentional shape, and
deciding that two files are the same game is a curation judgement (the owner's,
through Duplicates → Compare & merge), not something a sync should guess at.

---

## 11. Order of operations — import first, scrape second

Worth stating plainly because the intuitive order is backwards.

**Step 1 — ES-DE into the database.** The device script reads the gamelists on
the handheld and POSTs them to `esde-sync`. No ScreenScraper involvement at all.
§9 measured the metadata at **97–98 % already filled**, because ES-DE has
scraped this library before, so this single step lands a working library:
titles, descriptions, developers, publishers, genres, release years, players and
ratings, plus the play statistics nothing else in this app has.

**Step 2 — ScreenScraper fills what is left.** Two real gaps: the ~2 % of games
ES-DE never matched, and artwork beyond what the handheld uploads. That is a
much smaller job than scraping a whole library from nothing.

**Why not scrape first:** a scraper has to be told what to look for. Before step
1 the database is empty, so there is nothing to enrich and no way to tell a match
from a miss. After step 1 every row carries a real title, system and filename —
which is exactly what ScreenScraper matches on.

**How it went:** step 1 landed on 16.09.2026 (1,028 active variants and 866
optimized covers; dated record in `docs/archive/rp6-termux-widgets.md`). The handheld's
content widget later added the parsed source XML and original images. Step 2 is
the Scrape page, rewritten on 25.09.2026 (§16).

---

## 16. The rewrite (25.09.2026) — the full API map and the current design

### 16.1 Why

Measured against the live database before the rewrite: 1,030 retro games, **45**
ever matched, `provider_data` filled on **1**, `games.media` on **0**, age rating
3 %, modes 2 %, series 4 %, `game_platforms.region/wheel_url/box_url` 0 %. The
first version's per-game Scrape button (`apply_match`) never wrote
`provider_data` or extra media, and only about 11 of the ~25 fields their answer
carries were mapped. Storage: the `game-media` bucket already held **596 MB of
the Free plan's 1 GB** (537 MB ES-DE original PNGs, 52 MB ES-DE WebP covers,
13 MB ScreenScraper).

### 16.2 The API, completely (verified)

Sources: the official page (webapi2.php — much of it describes an OLD flat
layout; real JSON wins where they disagree), five real captured responses
(hash, crc, gameid and search lookups, 2023–2026, credentials redacted) and the
parsers in ES-DE, Skyscraper, RomM, Batocera, Recalbox and artie.

**Envelope.** `{header:{APIversion, dateTime, commandRequested, success, error}, response:{serveurs, ssuser, <payload>}}`.
`header.commandRequested` echoes the full request URL — **credentials included**.
Scalars are strings (`"0"`/`"1"` flags, ids as strings); list endpoints use numbers.
Known JSON defects: trailing commas, unescaped backslashes in synopses (parsed leniently).

**Endpoints.**

| Endpoint | Use | Notes |
|---|---|---|
| `jeuInfos.php` | one game + the matched ROM + media | params below |
| `jeuRecherche.php` | name search | `recherche` (≥ 4 letters after dropping "the" and a trailing `+`), `systemeid`; ≤ 30 results, full `jeu` shape minus `rom`/`roms`/`romid`/`cloneof`; no hit = `jeux:[{}]` |
| `mediaJeu.php` | a game image | `systemeid`, `jeuid`, `media` (token), `maxwidth`, `maxheight`, `outputformat=png\|jpg`, `crc`/`md5`/`sha1` → `CRCOK`/`MD5OK`/`SHA1OK`/`NOMEDIA` |
| `mediaVideoJeu.php`, `mediaManuelJeu.php` | video (mp4), manual (pdf) | same, **no resizing** |
| `mediaSysteme.php`, `mediaGroup.php`, `mediaCompagnie.php` | system art, genre/mode/rating pictograms, publisher logos | resizable |
| `systemesListe.php` | 250 systems with every naming convention | cached in `screenscraper_systems` (§6) |
| `genresListe`, `regionsListe`, `languesListe`, `famillesListe`, `classificationsListe`, `mediasJeuListe` (50 types), `infosJeuListe`, `infosRomListe`, `nbJoueursListe`, `supportTypesListe`, `romTypesListe`, `userlevelsListe` | catalogues | six languages (`nom_fr/de/en/es/it/pt`) |
| `ssuserInfos.php`, `ssinfraInfos.php` | account / server status | `ssuser` also rides along with every answer |
| `botNote.php`, `botProposition.php` | **write** (rate, propose) | not used |

Endpoints that do NOT exist (404): `modesListe`, `themesListe`, `stylesListe`,
`classificationListe` (it has an s), `compagniesListe`, `jeuxListe`.

**jeuInfos parameters.** `crc`, `md5`, `sha1` ("calcul … du fichier rom/iso/dossier existant en local"), `romtaille`
("Taille en octet du fichier ou du dossier") — at least one of the three hashes, ideally all, goes with the size unless
an application is exempt (the page, read 24.12.2026) — `systemeid`,
`romtype` (`rom`/`iso`/`dossier`/`fichier`), `romnom` (a filename, never a path
— a path is a 400), `serialnum`, `gameid`. A filename needs `systemeid` when no
CRC is sent; `gameid` alone works and returns `roms[]` but no `rom`/`romid`/`cloneof`.
A hash match wins over the name (the returned `rommd5` equals the one sent).

**`response.jeu`.** `id`, `romid`, `notgame` (names then carry a `ZZZ(notgame):`
prefix), `noms[{region,text}]` (`ss` = their canonical name), `systeme{id,text}`,
`editeur{id,text}`, `developpeur{id,text}`, `joueurs{text}`, `note{text}` (/20),
`topstaff`, `rotation`, `resolution`, `controles`, `couleurs`,
`synopsis[{langue,text}]`, `classifications[{type,text}]` (SS, PEGI, ESRB, CERO,
USK, VRC, Tectoy…), `dates[{region,text}]` (`YYYY` or `YYYY-MM-DD`), the group
arrays `genres`/`modes`/`familles` (series)/`numeros`/`themes`/`styles`
(`{id, nomcourt, principale, parentid, noms[{langue,text}]}`), `actions[]`
(control mappings), `tips[]`, `sp2kcfg`, `hacks[]` (with their own synopses,
media and a credentialed `downloadurl`), `medias[]`, `rom{…}`, `roms[]`.

**`medias[]`.** `{type, parent, url, region, crc, md5, sha1, size, format}` +
optional `support` (disc), `version`, bezel `posx/posy/posw/posh`. `parent` is
`jeu` for the game's own files; `editeur`/`developpeur`/`genre`/`famille`/
`region`/`joueurs`/`note`/`classification` are pictograms; `hack` belongs to a
hack. The URL's `media` parameter is the **token** the file is asked for by:
`box-2D(us)`, `support-2D(eu)[1]`, region-less `fanart`, `maps(1,0)`.

**`rom` / `roms[]`.** `id`, `romfilename`, `romsize`, `romcrc`, `rommd5`,
`romsha1`, `romserial`, `romtype`, `romsupporttype`, `romnumsupport`,
`romtotalsupport`, `romcloneof`, flags `beta demo proto trad hack unl alt best
netplay` (`netplay` came with a captured answer and is not on the page; "supports play over the internet" is our
reading of its name, so it is listed and warns of nothing), `retroachievement` ("Compatible Retro Achievement
(0=non / 1=oui)", on the page 24.12.2026), and `regions`/`langues` as parallel arrays (`regions_shortname[]`…).

**`response.serveurs`** rides along with every answer. Its fields, from the page's `ssinfraInfos.php` (24.12.2026):
`cpu1`–`cpu3` (percent, 5-minute average), `threadsmin`, `nbscrapeurs`, `apiacces`, `closefornomember`,
`closeforleecher` (0 = open, 1 = closed), `maxthreadfornonmember`, `threadfornonmember`, `maxthreadformember`,
`threadformember`. **No captured answer of the block is kept here**, so `serverStatus` reads it defensively: a missing or
odd field is unknown, never an error (§16.8). Read: the CPUs, the two `closefor…`, the member threads. Not read:
the others (they say nothing about our own requests).

**Codes.** Regions (44): ae afr ame asi au bg br ca cl cn cus cz de dk eu fi fr
gr hu il it jp kr kw mex mor nl no nz oce pe pl pt ru se sk sp ss tr tw uk us
wor za (Spain is `sp`). Languages (21): cz da de en es fi fr hu it ja kr nl no
pl pt ru sk sv tr tw zh — in practice de/en/es/fr/it/pt.

**Errors** (plain text; a failed login is often HTTP **200**): 400 missing
fields / bad hash / path in `romnom`; 401 closed to non-members (server CPU >
60 %); 403 bad developer login; 404 not found; 423 fully closed; 426 software
blacklisted ("Le logiciel de scrape utilisé a été blacklisté"); 429 thread or per-minute limit; 430 daily quota; 431 too many
unrecognised ROMs today.

**Account (measured 25.09.2026).** Level 10, premium, **7 threads**, 100,000
requests/day, account-wide (the handheld's ES-DE scraping spends from the same
counter); `maxrequestspermin = 1024 × (maxthreads + 1)`; resets at midnight CET.

**Licence.** Media is CC BY-NC-SA 4.0 — the app credits ScreenScraper.fr.

### 16.3 Storage — the constraint and the choice

- Free plan: 1 GB storage, 5 GB egress, **no** image transformations (Pro only,
  billed per source image), no Smart CDN. Over quota: a one-off grace period,
  then **every request in the project returns 402** — tasks, food and training
  too. So a budget check in code is required, not optional.
- Edge functions: 2 s CPU per request, 150 s wall clock (free). WebP encoding in
  WASM (jSquash) measured 0.1–0.9 s CPU per image in Node and needed `.wasm`
  bundling that the hand deploys of the time (Dashboard) could not do —
  rejected. Deploys use the CLI since 12.10.2026, so the CPU cost is the
  remaining reason. ScreenScraper resizes for free (`maxwidth` +
  `outputformat`), so that is what Save uses.
- Measured sizes: box art 162–734 KB PNG → 24–61 KB at 640 px; a transparent
  logo 63 → 14 KB; a native-resolution pixel-art screenshot is 3–4 KB as PNG
  and gets *bigger* as JPEG (hence "small originals stay PNG").
- External stores were evaluated: Cloudflare R2 (10 GB free, free egress, but
  proper public serving needs a Cloudflare-hosted domain), Backblaze B2 (public
  buckets need payment history), ImageKit/Cloudinary (metered credits), GitHub
  Pages/jsDelivr (their terms forbid media hosting). None beats "store little,
  link the rest" for one user.
- **The model:** per media type **Copy** (resized copy, counted against the
  budget), **Online** (nothing stored; the `screenscraper-media` proxy streams
  it when viewed, browser-cached until its signature expires) or **Skip**.
  The function reads `game_media_usage()` and reserves room for the WHOLE save
  before copying anything (`decideMediaModes`); what does not fit is shown
  online instead and the result says so. The budget (default 800 MB) is capped
  at **850 MB** in code (`HARD_CAP_MB`; lowered from 950 MB on 04.10.2026 to
  leave 130 MB for the Kobo buckets — inbox 100, covers 20, sleep images 10,
  migrations 125/127), and the ES-DE pushes
  (`esde-content-sync`, `esde-media-sync`; both retired 21.12.2026) refused uploads past the same 850 MB
  with 413 `storage_full`. Unused copies can be found and deleted from the
  settings sheet (`cleanup`, dry run first). Defaults copy box front/back,
  screenshot, title screen, fan art and the HD logo (≈ 285 MB worst case for
  1,100 games), link 3D box/spine/texture/cartridge/Steam grid/logos/
  marquees/manual, skip composites/bezels/themes/pictograms/video.
- **The ES-DE originals** (537 MB on 25.09.2026; the card's full set is about
  2.5 GiB, see `docs/archive/rp6-termux-widgets.md`) are the obvious reclaim — they are on
  the handheld's SD card anyway. On 13.10.2026 the owner deleted them; Storage
  keeps low-resolution pictures only (`docs/archive/rp6-termux-widgets.md`).

### 16.4 The credential problem, solved twice

Every ScreenScraper URL carries all four credentials. The first version solved
it by downloading and re-hosting everything it showed (costly: every preview a
Storage object). The rewrite keeps that for **Save** and adds a proxy for
everything else:

- `screenscraper-media` takes `j` (game id), `s` (system id), `m` (their media
  token), optional `w`/`f` (resize), `e` (video/manual) and `k` — an HMAC-SHA256
  of `ssm2|<game>|<system>|<expiry>` (`x`) keyed from `SCREENSCRAPER_MEDIA_KEY`
  or, without it, the service-role key (hashed with a label first), truncated
  to 32 base64url characters, compared in constant time. The expiry is the end
  of NEXT week — one value all week, so URLs and browser caches stay stable,
  and no link outlives two weeks; a request claiming more than two weeks ahead
  is refused. `screenscraper-sync` issues it with every candidate
  (`media_sig` + `media_exp`) and, for saved games, per visit through the
  `sign` action — **it is never stored**. The browser can build a URL for ANY
  file of that game (at fixed widths 120/200/360/640/1280) and nothing else.
  JWT verification is off (an `<img>` cannot send a header).
- The function adds the credentials server-side, follows at most one redirect
  and never with them, passes through only file content types and a header
  whitelist (+ `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`,
  inline disposition — manuals without the sandbox CSP, which PDF viewers
  refuse), and maps their plain-text answers to 404/503 without echoing them.
- `screenscraper-sync` is **owner only** (`HEVY_USER_ID`, else 403).

### 16.5 Contract (`screenscraper-sync`)

| Action | Body | Answer |
|---|---|---|
| `status` | — | account (level, premium, threads, used, max, misses), `remaining_today`, `storage` (per category + budget/hard cap), library counts, `systems_known` |
| `storage` | — | `{ total, groups[], budget_mb, hard_cap_mb }` from `game_media_usage()` — no ScreenScraper request |
| `refresh_systems` | — | re-reads `systemesListe.php` into `screenscraper_systems` (§6); `{ systems }` |
| `sign` | `items[{jeu_id, system_id}]` (≤ 60) | fresh `{sig, exp}` per game for the media proxy (never stored) |
| `search` | `game_id?` (the picked game, §16.8), `name?`, `system?` (ES-DE folder or id), `rom?` `{filename,size,crc,md5,sha1,serial}`, `jeu_id?`, `previous_id?`, `use_name?`, `use_rom?` | `candidates[]` (normalized, signed), `outcomes[]` per lookup, `system`, `remaining_today` |
| `candidate` | `jeu_id`, `matched_by?` | one candidate (all dumps) + `record` (their answer minus URLs) |
| `apply` | `game_id`, `jeu_id`, `system?`, `rom?`, `fields{field: fill\|replace\|skip}`, `media[{type, token, mode: store\|on_demand}]`, `overrides{title_region, description_lang}`, `matched_by`, `prefs?`, `run_id?` | `result{outcome, verified_rom, written[], skipped[], media[], bytes_stored, remaining_today}` |
| `find_batch` | `game_ids` (≤ 10) | per game: best match (previous id → the file's hash or verified name → name) or why not; `waiting: true` on a game nothing was decided about (a refusal, or the round passed 60 s) |
| `apply_batch` | `items[{game_id, jeu_id, system, rom_filename, matched_by}]` (≤ 5, deadline-bounded) | per game results (+ `not_started`; `waiting: true` when ScreenScraper refused before anything was written), saved defaults |
| `undo` | `run_id`, `game_ids?` | latest apply per game only; restores prior values where unchanged since, removes copies nothing references |
| `cleanup` | `dry_run` | ScreenScraper copies nothing references: count/bytes, or deleted |

Beside its own fields, an answer that asked ScreenScraper may carry `stopped: { kind, message }` (the refusal that
ended it, §2b) and `servers: { state: 'closed' | 'busy' | 'ok', cpu }` (§16.8).

The browser never sends a field value — only choices. The function refetches the
entry (by ROM first when ROM info is known, so the answer carries this dump's
`rom` block), refuses when a different entry comes back (`stale`), and applies
the choices against the live row. A save clears `needs_review`; undo restores it.

### 16.6 Where the data lives

- `games.ss_jeu_id` / `ss_scraped_at` — the match marker. **Never**
  `external_source`/`external_ref`: those are the ES-DE sync's (`esde-sync`
  upserts on them); the first rewrite overwrote them and broke that sync for
  the affected games — migration 104 moves those ids to `ss_jeu_id` and puts
  `esde`/`manual` back.
- `games.provider_data` — a small v2 pointer only (`jeu_id`, `rom_id`, system,
  `matched_by`, `verified_rom`, `saved` type → Storage URL, `linked` type →
  chosen version token, `media_count`, `run_id`, `fetched_at`).
- `game_scrape_records` — one row per game: the normalized record (every
  title/date/rating board/dump/hack/tip, the full media inventory) and, with
  "Save their full record", their raw answer minus URLs. Owner read-only,
  written by the function, deleted by undo.
- `scrape_decisions` — the journal: `written_values`, `prior_values`,
  `replaced_paths`. The browser can read it (Recent saves) but not write it;
  no audit trigger (it is itself the audit).
- Storage `game-media/screenscraper/<game>/…` — copies only; unique paths per
  save, so undo can restore the previous copy and `cleanup` can find orphans.
- `screenscraper_prefs` — "What to save" (field policies, media modes, image
  size, region and language order, full-record switch, budget).

### 16.7 Known limitations — reviewed and accepted (26.09.2026)

- **Proxy links are per game, not per file** (`screenscraper-media`): one
  signature opens any file of that game on that system until it expires (end of
  next week). A leaked link can stream that game's manual or video for up to two
  weeks, spending the shared daily allowance; the proxy has no quota floor of its
  own (it cannot see the counter without an extra request per file). Accepted:
  the owner is the only user and links are never stored.
- **Undo does not bring back the previous full record** (`game_scrape_records`
  holds one row per game; undo deletes it). A re-scrape fetches it again.
- **The storage budget is checked per save**: two saves running at the same
  moment (two tabs) each reserve against the same usage reading and can
  overshoot the budget by one save's copies. The 850 MB hard cap and the ES-DE
  guard still hold.
- **Changing "What to save" during an open review** does not change that
  review's choices (they are seeded when it opens); the next review uses the new
  settings.

### 16.8 Found by the file's hash (24.12.2026)

The owner, 24.12.2026: "Also check screenscrapoer api configuration and the original api documentation / A general
check to improve the process and additional features", and to the lead's five findings: "Do all that will help".
Everything below is the lead's and the builder's reading of that. Sending the owner's ratings to ScreenScraper
(`botNote.php`) is not part of it: it publishes them.

**Where the hashes come from.** The Odin works them out (`docs/esde-sync.md`), `esde-sync` checks and stores them on
the variant (`game_platforms.esde_rom_hashes`, migration 247). `screenscraper-sync` reads that row itself, by account
and game, and **checks every field again** (`storedHashes`): the browser can write the table, so what is read back is
input. A batch never takes a hash from the request, and the row's hashes are used only beside the row's own file name.

**What is asked** (`planRomLookups`), one `jeuInfos` request at a time, until an answer is about this file:

1. the file **as it is**: CRC32, MD5, SHA1, its size, its name and the system. First, because that is what the page
   defines (the local file's hash and size), what Skyscraper sends unless told to unpack and what ES-DE's hash search
   sends (their source, read 24.12.2026), and the only set with all three hashes. (The page's own example,
   `romnom=Sonic The Hedgehog 2 (World).zip&crc=50ABC90A&romtaille=749652`, is smaller than the unpacked cartridge, so it looks like the ZIP itself — an inference, the page does not say.)
2. for a ZIP that holds one file: that file's CRC32 and size, with the same name and system. The same cartridge has
   another hash in every ZIP and one inside; whether their database knows it is not documented.
3. the file name and system alone — word for word the request from before there were hashes.

Most games need one request, as before. A second or third goes out only while no answer is about the file; a request
that gets no real answer (busy, no connection) ends the row — a file already proven by then stays proven — and
neither a lookup round nor a save round starts a further game after 60 s.
**The third exists because of one rule: a hash must never cost a match the name found.** That an unknown hash is
answered by name is ScreenScraper's known behaviour, but it is not on their page.

What it costs: a game ScreenScraper does not know at all is now up to three misses instead of one, so the separate
allowance for misses (10,000 a day here) drains up to three times faster for such games. The floor holds: nothing
starts with fewer than 50 misses left.

**What counts** (`romBasis`):

| The answer | Read as |
|---|---|
| its `rom` carries a hash of this file, **and so does an entry of `roms[]`** | `hash` — the surest: Fix all saves it without a tap, whatever the file is called |
| its `rom` has the file's name, on the game's own, known system | `filename` — sure, also when its size or CRC differ from the Odin's (theirs may be the unzipped dump) |
| neither | `filename_guess` — waits for a tap |

- **Which hash decides** (`sameDump`): the strongest one both sides have — SHA1, then MD5. A CRC32 is short enough for
  two files to share, so it decides only when neither of those is on both sides, never as all zeros, and only when the
  sizes agree (where both are known).
- **Why `roms[]` too** (`verifyHashMatch`): when ScreenScraper does not know a hash it guesses by name, and whether
  that guess's `rom` block then repeats the hash it was *asked with* is not known. So `rom` alone proves nothing; the
  hash must also stand in `roms[]`, their own list of the game's known dumps (the raw answer, no cap). No list, no
  proof: the name decides. **Untried on a live answer** (24.12.2026).
- **The console:** a hash says nothing about it, so it is sure on the game's own system only. In Find and Fix all, an
  entry filed under another system — or any, when the game's system is not in their list — is marked "system not
  confirmed" and waits for a tap. One game marks it when the form names a system and the entry is on another one; with
  "Any system" there is nothing to confirm. A **name** is never verified without the game's system: two consoles have
  files of one name.
- A hash typed by hand in One game is asked as typed, and there a different CRC still unmakes a name match, as before.

A save asks and proves the same way; with a hash match it may fill "ROM verified", as it always could.

**One game** fills its form with the stored size and hashes (the file as it is) when a game is picked, and its search
sends the game's id, so the function tries the file inside a ZIP too — the same match as Fix all's.

**RetroAchievements** (a service that adds achievements to old games; they work with exact dumps only): the matched
dump's `retroachievement` flag shows as a small mark on a search result and at "Matched ROM" in the record (the review
and the detail's ScreenScraper block) — only when that dump was matched **by the file's hash** (a saved game: found so,
or "ROM verified", which only a hash writes); another file may carry the same name. It is never a warning marker. A
game saved before 24.12.2026 shows it after its next scrape. No column on `games`, no filter.

**Their servers.** Scrape shows one line only when something is wrong, from the block every answer carries — no
request is made for it, so there is nothing to say before the first lookup, and it is forgotten after ten minutes:
"ScreenScraper is partly closed — lookups may be refused." (`closeforleecher = 1`), or "ScreenScraper is very busy —
lookups are slow." when guests are shut out, a CPU is over **60 %**, or every member thread is taken. 60 % is their own
line: above it their error 401 calls the servers saturated and shuts guests out (`BUSY_CPU`).

Verified by `scripts/verify-screenscraper-sync-edge.cjs` (the real handler against a made-up ScreenScraper),
`scripts/verify-screenscraper-v2.cjs`, `scripts/verify-tg-scrape-queue.cjs` and, on the page,
`scripts/audit-games-fix-all.mjs`. **Not tried against the real ScreenScraper**: which of a ZIP's two hashes they
know, what `rom` and `roms[]` hold after a hash was asked for, and the real shape of `serveurs` will show with the
first runs.
