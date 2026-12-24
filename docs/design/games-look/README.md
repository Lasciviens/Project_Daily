# Games — the look the owner picked (C), as pictures

**Built (24.12.2026)** — Part 4 of `docs/features/games-plan.md`; how the page works is in `docs/features/games.md`. These
pictures are what it was built against. Nothing here is app code; delete this folder once the look has shipped.

**The owner's pick (24.12.2026):** shown three directions side by side (A — the app's own look, B — covers first,
C — between the two), the owner answered "C".

**What C is** (the description the owner saw): the app's standard header, tabs, cards and bottom sheet, with a cover
grid like Media's as the library — three covers across on a phone, nine on a laptop, the platform on the cover, status
and rating under it; a game opens in a popup shaped like Media's (art on top, status buttons, stars). One **Fix** tab:
Not scraped → Fix all · Duplicates → Merge all · Needs review, and the running "Fix all" below.

**Pictures:** `C-phone-library.png`, `C-phone-game.png`, `C-phone-fix.png` (402×874, drawn at twice the size). The
laptop and dark pictures are drawn again by `node docs/design/games-look/shoot.cjs` from `C.html` (run from the repo's
root; it needs the pre-installed Chromium). Every title, cover and number in them is made up.

**Two things the pictures changed, confirmed by the owner (24.12.2026)** — the lead asked, the owner answered each
with "Ok":
- "Wishlist and Completed become choices in the status filter instead of their own sections. Is that OK?" — "Ok". The
  tabs are Library · Queue · Fix · Stats.
- "IGDB and the Steam / PlayStation tabs have no place in the pictures yet. I'd put them under a small "More" menu." —
  "Ok".

**Guesses in the pictures** (the artist's own list): a full release date may be only a year in the data; the "Looking
up <game>" line and the candidates' covers in "Waiting for your pick" depend on what Parts 2 and 3 really return; on a
laptop the app's full side bar may show instead of the narrow rail and leave less width; Media's corner status belt was
left off because it covered the titles drawn on the made-up covers.

**The artist's estimate of the work:** the library, the phone shell, the header and the game popup are rebuilt on the
app's parts (about 44 files, 3,900 lines of today's Games code), plus one shared cover tile (Media's is tied to film
posters today). Analytics and Scrape can keep their `tg-` classes at first, so `testGame.css` shrinks instead of going
at once. About three steps, each usable on its own.
