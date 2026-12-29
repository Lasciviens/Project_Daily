# Lasci's Board — Theme & UI System

> The single reference for how every screen looks, moves and talks to the database.
> Read it before building or restyling any UI. When something new comes up, it follows this document;
> when this document doesn't cover it, extend the document in the same change.

**Where it lives in code**

| Concern | File |
|---|---|
| Colour, shadow, geometry and z-index tokens (light + dark) | `src/index.css` (`:root`, `:root.dark`) |
| Tailwind names for the tokens | `tailwind.config.js` |
| Accent presets (full 50–950 scales) | `src/shared/theme/accent.ts` |
| Chart colours for SVG | `src/shared/theme/useChartColors.ts` |
| React UI primitives | `src/shared/ui/` (`import { Card, Button, … } from '<relative>/shared/ui'`) |
| Popup chrome + the shared popup system | `src/shared/modals/` |
| Query keys, stale times, invalidation groups | `src/shared/query/` |
| Mutation primitive | `src/shared/hooks/useMutationWithFeedback.ts` |
| App shell (sidebar, top bar, phone header, tab bar) | `src/app/shell/`, nav registry `src/app/navigation.ts` |

---

## 1. Principles

1. **Calm, cool, precise.** Cool slate surfaces, one blue accent, panes of glass instead of borders, soft long shadows.
   Colour is information, not decoration: the accent marks *what you can act on / what is selected*,
   tones mark *status*. Everything else is neutral.
2. **Tokens, never literals.** A component never writes a hex, `rgb()`, `amber-*`, `gray-*`, `red-500`
   or `bg-white`. It uses a token class (`bg-surface`, `text-fg-muted`, `border-line`, `bg-accent-500`,
   `data-tone="danger"`). Both themes then work with zero per-component branching.
3. **One way to do each thing.** One card surface, one button family, one popup chrome, one way to
   open an entity popup, one mutation primitive, one place for query keys. If you need a variant,
   add it to the primitive — don't fork it.
4. **Elements content-sized; pages fill width with columns.** A card never stretches because the
   screen is wide; the page adds columns (`PageBoard`, §6.3, §6.6 W7).
5. **Mobile-first and compact.** Check the phone layout: no extra lines, nothing overlapping or squashed, the space used. No minimum button size (owner, 13.10.2026); the primitives keep touch targets comfortable.
   Hover is an enhancement (`@media (hover: hover)`), never the only way to reach an action.
6. **UI → hook → api → Supabase.** Components never import the Supabase client. Popups load their
   own data by id. Mutations own their feedback and their cache invalidation (§10).

---

## 2. Colour

All tokens are RGB triplets (`--ink-900: 15 23 42`) so Tailwind's `/alpha` modifiers work
(`bg-scrim/45`, `border-accent-500/30`). `:root.dark` redefines the same names; the `.dark` class on
`<html>` is set by the theme store (Light / Dark / System in Settings).

### 2.1 Surfaces

| Semantic class | Legacy alias | Light | Dark | Use |
|---|---|---|---|---|
| `bg-canvas` | — | `#F3F5F9` | `#06090F` | Page background behind everything |
| `bg-surface` | `bg-cream-50` | `#FFFFFF` | `#0D121C` | A box on the page itself. Inside a card or a popup it is the pane's own colour (see-through, §4) |
| `bg-surface-2` | `bg-cream-100` | `#F3F5F9` | `#141B27` | Recessed fills: inputs, selects, secondary buttons, badges, thumbnails |
| `bg-surface-hover` | `bg-cream-200` | `#EEF2F8` | `#171F2D` | Hover / press tint of rows and buttons |
| `bg-scrim` | `bg-ink-950` | `#020617` | same | Always-dark: modal backdrop, text shade over photos |
| `bg-well` | — | `#F0F2F6` | `#B0B8C5` | The picture well behind a product photo (Shop's tiles). The photo is multiplied onto it (`mix-blend-multiply`), so a store photo's white ground takes the well's colour: a dimmed light grey in dark, where white photos would glare and a dark product must still show |

### 2.2 Lines and text

| Semantic | Legacy | Light | Dark | Use |
|---|---|---|---|---|
| `border-line` | `border-ink-200` | `#E3E7EE` | `#1F2735` | The 1px hairline: dividers, chips |
| `border-line-strong` | `border-ink-300` | `#CFD6E1` | `#303A4B` | Floating surfaces, hovered selects, scrollbar thumbs |
| `text-fg` | `text-ink-900` | `#0F172A` | `#EEF2F7` | Headings, primary values |
| `text-fg-2` | `text-ink-700` | `#334155` | `#C6CEDB` | Body text, nav labels, menu items |
| `text-fg-muted` | `text-ink-500` | `#5A6272` | `#9AA4B6` | Meta, subtitles, section labels |
| `text-fg-faint` | `text-ink-400` | `#676F7E` | `#808A9D` | Placeholders and the least important words: 4.5 : 1 on a white pane. On an `svg` or an `.icon-btn` it is the lighter `--ink-icon` (`#949CAA` in light): a small arrow is a picture, not a word |

The legacy names (`cream-*`, `ink-*`, `canvas`) are kept because thousands of existing classes use
them; they resolve to the same variables. **New code uses the semantic names.** Never use
`text-white` for text on a filled accent — use `text-on-accent` (a yellow accent needs dark text).
Text on a filled `bg-danger` (the danger button, `.btn-danger`) is `text-on-danger` (`--on-danger`):
white on the light theme's red, near-black on the dark theme's lighter red, where white is only
2.6:1. `text-white` is still correct over a photo.

### 2.3 Accent

The accent is the only saturated brand colour. Default **Blue** (`#2563EB` light / `#2F6BFF` dark);
the user can pick Orange, Red, Purple, Yellow or Slate in Settings. Every preset defines a full
`accent-50 … accent-950` scale per theme plus `--on-accent`, applied inline on `<html>` by
`applyAccent()`. Rules:

- `bg-accent-500 text-on-accent` — primary buttons, the active pill tab. (The phone tab bar's active tab is `text-accent-600` icon + label on the glass pill.)
- `hover:bg-accent-600` — hover of a filled accent control. (In dark, 600 is *lighter* — intended.)
- `bg-accent-50 text-accent-600` (or `-700`) — selected rows, active nav item, icon chips, soft badges.
- `text-accent-600` — text links and "Clear filters"-style actions.
- `ring/border-accent-500` — focus halo, dragged-over targets.
- **Never** use the accent for a data series, a status, or decoration (the one exception: the dimmed header art, §6.5). If everything is blue, nothing is.

### 2.4 Status tones

Status (priority, sync state, health, due/overdue, done…) always goes through a **tone**, never a
literal colour. Tones: `success · warn · danger · info · neutral · highlight · upcoming · star · accent`, each with
a `-soft` background.

```tsx
<ToneDot tone="success" />                     // 8px dot (.tone-dot)
<TonePill tone="warn">Due today</TonePill>      // soft pill with tinted label (.tone-pill)
<span data-tone="danger" className="tone-text">Overdue</span>
<span data-tone="info" className="tone-soft">…</span> // soft tint only
<div className="bg-danger-soft text-danger">…</div>   // Tailwind classes work too (not for `accent`)
```

`.tone-pill`'s display and box limits (`inline-flex`, `max-width:100%`, `min-width:0`, `overflow:hidden`)
sit in a zero-specificity `:where(.tone-pill)` rule, so utilities on a pill (`hidden sm:inline-flex`,
`max-w-[10rem]`) win.

`data-tone` sets `--tone` / `--tone-soft` / `--tone-fg`; `neutral` and `star` labels use the darker
`--neutral-fg` / `--star-fg`, since the dot colour is too faint for words (the light gold star is
1.7:1 on white; `--star-fg` is ≥ 5:1 there, and the dot colour itself in dark). `accent` has no `-soft` Tailwind class —
use `data-tone="accent"`.

**A tone as a word is darker than its dot in light mode** (26.12.2026): the plain `success`, `warn` and `danger` are 2.8–3.9 : 1
on a pane or on their own soft tint, so `.tone-text`, `.tone-pill`, `.tone-badge` and the classes `text-success` / `text-warn` /
`text-danger` use `--success-ink` / `--warn-ink` / `--danger-ink`, at least 4.5 (dark: the tones themselves). Dots, fills, rings
and lines keep the tone. The accent as a word (`text-accent-600`, a tone pill's `accent`) is its 400 in dark mode for the same
reason (`--accent-ink`); its fills keep 500 and 600.

Map a domain enum to tones **once**, next to the enum (e.g. `PRIORITY_TONE: Record<TaskPriority, Tone>`),
and import that map everywhere. No per-component colour maps.

| Tone | Means |
|---|---|
| `success` | done, healthy, on track, connected |
| `warn` | due soon, needs attention, expiring |
| `danger` | overdue, failed, destructive, disconnected |
| `info` | informational, in progress — cyan, deliberately never the accent hue so a status can't read as a link |
| `neutral` | idle, unknown, cancelled, not started |
| `highlight` | a special category the user flagged (wish, favourite) |
| `star` | ratings, streaks |
| `accent` | the *current* item (Today, "N open", the default list) and in-flight work (the loading toast) — never good/bad || `upcoming` | not out yet (Coming soon) — indigo |

**Status stages — one meaning, one colour, on every page** (`src/shared/theme/stage.ts`, owner
02.10.2026). A feature's status enum maps onto a `Stage` first (`stageTones({...})`), never straight
to a tone, so the same meaning reads the same everywhere — media covers and the title popup, Games
(`playStatusTones.ts`), Work, Projects, tasks, Dev Requests:

| Stage | Tone | Statuses |
|---|---|---|
| `idle` | neutral (grey) | Unwatched, Backlog, To-do, Open, Pending, Archived |
| `planned` | highlight (purple) | Wishlist, Planned |
| `upcoming` | upcoming (indigo) | Coming soon |
| `active` | info (cyan) | Watching, Playing, In progress, Active |
| `paused` | warn (amber) | Paused, On hold, Waiting |
| `done` | success (green) | Completed, Done |
| `dropped` | danger (red) | Dropped, Cancelled, Dismissed |

A status picker uses `.stage-option` (one button per status, `data-tone` from its stage; the
picked one fills with its soft tone). Checked by `scripts/verify-status-stages.cjs`.

### 2.5 Charts

SVG attributes can't read CSS variables, so charts call `useChartColors()`:

```tsx
const c = useChartColors()
<Bar fill={c.series[0]} /> <CartesianGrid stroke={c.grid} /> <XAxis tick={{ fill: c.axis }} />
```

- `c.series[0..5]` — teal, violet, plum, rose, lime, slate (`--chart-1…6` in `index.css`):
  categorical, colour-blind distinct, **never the accent hue**, and no series shares a status tone's
  hue (series 3 was amber = `--warn` / `--star` until 2026-09-29). Series 3 (plum) is darker than the
  violet in both themes, so the two stay apart in every colour-vision type (ΔE ≥ 34 against series
  1/2/4/5 under normal, protan, deutan and tritan simulation). Use them in order. Food's macros use
  all six: calories 2, protein 1, carbs 3, fat 4, fiber 5, sugar 6.
- `c.success / c.warn / c.danger / c.info / c.neutral` — only when the series *is* a status (e.g.
  over/under a target). `c.accent` exists for a selected point, never a series.
- Grid lines `c.grid`, axis ticks `c.axis`, tooltip surface `c.tooltipBg`.
- Shared kit in `src/shared/components/charts/`: `BarLineChart` (the canonical translucent bar + dotted
  line, deduped tooltip, `rangeKey`, `yDomain`), `chartKit.ts` (`TOOLTIP_BOX` for custom tooltip
  content, `useTooltipStyle()` for recharts' built-in one), and
  `compactAxisTick` (`axisFormat.ts`). Reuse them before styling a chart by hand.
- **Category tints** — the same series as CSS, for a thing's identity outside a chart (Shop's picture
  tile with no picture): `data-tint="1…6"` + `.tint-fill` (the series at 16 %), `.tint-well` (the series from
  26 % at the top left to 10 %: a default picture's ground) and `.tint-ink` (the series mixed 70 % towards the
  strongest ink, so initials and icons read on the fill in both themes). One tint per top category, stable by
  its id (`wishTile.tintOf`); no category is the slate. Never a status, never the accent.
  `.tint-dot` is the tint solid (a small identity mark) and `.tint-check` a checkbox in the tint when the box is
  the key to that colour — Personal → Month's kinds (tasks 1, training 2, plans 6, media 4, money 5; Plans is the slate, as the
  plum beside Training's violet read as one purple): the checkboxes that show or hide them. Under a date the kinds
  are marked by their emoji, not the tint (owner, 11.12.2026: "only dots is not helpful, small emojis please" — the
  exception in §5 Icons); the box keeps its tint beside the emoji.
- **Identity colours stay literal**: third-party brand colours (a transit operator's line colour, a
  fitness service's brand orange) and physiological categories that users know by colour (sleep
  stages) are data, not chrome. Keep them in one constant per feature.
- Bars start at zero; trend lines may zoom (see `docs/features/training.md`). Tooltips dedupe series.

---

> **DATE FORMAT (owner rule, absolute): `DD.MM.YYYY` for every visible date — `29.09.2026`.** No month names, no slashes, no ISO strings, no locale output, no time on a date-only field or picker. Details below.

## 3. Typography

**Inter Variable** (bundled with `@fontsource-variable/inter`, works offline), `cv11` + `ss01`
features, antialiased. `index.html` preloads its Latin file, so text starts in Inter; until a file
arrives (a first visit, a cleared cache) text draws in `Inter Fallback` (`index.css`): Arial sized to
Inter's widths (105.5 % regular, 101.5 % bold, measured on the app's own text) with Inter's ascent and
descent, so the swap changes letter shapes and moves nothing. It stands in only for what Inter's Latin
and Latin Extended files draw (their `unicode-range`): a character no Inter file has (→, ✓) draws in the
system font. A new font gets the same: a preload and a measured stand-in (`verify-layout-shift`). **Tabular numbers** (`tabular-nums`) on every count, KPI, date, time and
duration. **The ONLY visible date format is `DD.MM.YYYY`** (`15.09.2026`, owner rule): times are
`HH:MM` (24h), a weekday may lead (`Tue 15.09.2026`), ranges read `21.09.2026 – 27.09.2026`, and
relative words (today, yesterday, 5 days ago) stay where they are used. Always go through
`src/shared/utils/dateFormat.ts` (`formatDate`, `formatDateTime`, `formatDateRange`,
`formatWeekdayDate`, `formatWeekRange`) — never `toLocaleDateString`, `Intl.DateTimeFormat` or a
date-fns pattern with month names. Two exceptions: chart axis ticks may drop the year
(`formatDayMonth` → `15.09`), and Health's range bar (`healthDateLabels.numericSpanLabel`,
`21.09 – 27.09`). A calendar's month heading (`September 2026`, `formatMonthYear`) names a month,
not a date. Typed dates use `DateInput` (DD.MM.YYYY), not a native `<input type="date">` or `datetime-local` (a "when did you watch it" style picker asks for a day, never a time).
**One date picker** (owner, 26.12.2026, with a picture: "Second attachment is showing how all date selection should look
like. Go through all dates and do exact like this"). Every date and time is picked in `DatePanel`: the month's name with a
› (it opens the years and months), ‹ › on the right, MON–SUN, the month's own days only, the picked day a filled circle in
the text colour, today tinted in the accent, days that can't be picked dimmed; a **Time** row with a chip (it opens the
wheel) where the value has a time; **Reset** and a round **✓**. `DatePopover` opens it on glass under its field, with a
small arrow to it (above the field where there is no room). A pick shows in the field at once and is the value when the
panel closes, by ✓, Back or a tap beside it; Esc leaves everything as it was. Reset empties a field that may be empty
(`optional`) and puts any other back as it was. `live` (the item screen) makes every pick the value at once, because the
timeline follows it. What to use:

| For | Use |
|---|---|
| a day in a form | `DateInput` (its icon on the left; `optional` when it may be empty) |
| a day and its time, one field | `DateTimeInput` (`TimeField.tsx`) |
| a time alone | `TimeInput` (`TimeField.tsx`) |
| stepping through days | `DateNav`: ‹ day ›, with `value` + `onPick` the day itself opens the picker |
| a pill on the item screen | `DatePill` (`plan-modal/ItemRows.tsx`) |
| a sheet that asks for nothing else | `DatePanel` in the sheet itself ("When did you watch it?") |
| several days at once | `DateCalendar selected` (a repeat's own dates) |

Never a calendar, a pair of hour and minute lists or a native date field of a screen's own (`verify-date-picker`). One exception:
the Kobo's AutoWarmth times (`kobo/ListEditors.tsx`), because KOReader counts them from −1 (the day before) to 24 and to the minute,
which the wheel (00–23, five minutes) can't say. With a
mouse a `DateInput` is still typed, in a fixed `__.__.____` mask (a key writes or clears one digit and nothing shifts;
`07122026`, `071226`, `7.12.26`, `7-12-2026`, `7/12/26` and pasted dates are taken; a two-digit year is 20yy; an impossible
or out-of-range date shows red and isn't saved — `dateMask.ts`, `verify-date-mask`); on touch the whole field opens the
picker (typing made iOS draw the caret where the sheet was before it animated in). The years list opens on the shown year
(↑/↓, Page Up/Down, Home/End): a year moves the view at once, a month goes back to the days, the arrows step a year
meanwhile and Escape returns to the days — ten years back is three taps, not 120 (`dateCalendarMath.ts`,
`verify-date-calendar`).
A chart's month bars may name the month ("January", no year when the year is already picked); a
date never does.

**Poster covers** (Media): one `PosterTile`. Status is a small round icon in the top-left corner (`StatusMark`, the one component that draws it) using `.poster-belt` + `data-tone` — fixed dark colours, not theme tones, because it sits on artwork in both themes and must stay readable (≥ 4.5:1); the icon says the status too, the whole word is its tip and its spoken name (the lead's decision, 24.12.2026, from the pictures sent to the owner; a belt with the word across the corner until then). A score banner runs along the bottom. The user's own rating is never drawn on a cover; in the library it stands under it, at the end of the year's line. A poster that is missing is a film icon on the surface colour in the same box (`integrations/tmdb/Poster.tsx`), in every grid and row — never an `<img>` without a picture.

**Product pictures** (Shop's Wishlist tiles, `components/tileKit.tsx`): a belt across the corner of the picture well, in the same fixed colours, its size in `cqw` — **one** per tile, the first that holds of At target · Lowest seen · Restocked · Deal on · Need it (`wishTile.beltOf`), a tone, never the accent; a belt's word fits the corner (about 11 letters at 10rem). A non-default priority is a tone pill with its word in the well's top-right corner (colour is never the only signal). A thing with no picture of its own shows its category's **default picture** — a lucide icon, `strokeWidth` 1.5, 44 % of the well's height, 75 % opacity, `.tint-ink` on `.tint-well` (§2.5), centred like Apple's placeholders; never a stock photo or an emoji — and with none, its initials on the tint, drawn as SVG text so they scale with the tile.

| Class | Size / line | Weight | Role |
|---|---|---|---|
| `text-page` | 24 / 30 | 700, `tracking-tight` | Page title (≥ `sm`) |
| `text-head` | 19 / 26 | 700 | Page title on phones, phone header |
| `text-title` | 17 / 24 | 600 | Popup / sheet / drawer title, the top bar's route name, hero card title |
| `text-lead` | 15 / 22 | 600 | Card title; sheet rows on phones |
| `text-ui` | 14 / 20 | 600 | Buttons, emphasised rows |
| `text-body` | 13 / 20 | 400–500 | Body text, controls, list rows (the default UI size) |
| `text-meta` | 12 / 16 | 400–500 | Subtitles, timestamps, secondary values |
| `text-micro` | 11 / 16 | 600 uppercase `tracking-[0.09em]` | Eyebrow labels (`.section-label`, `.field-label`), badges |
| `text-kpi` | 26 / 30 | 700 `tracking-tight` | Big numbers |

Rules: weights are 400/500/600/700 only; bold is for titles and numbers. Do not invent in-between
sizes (`text-[12.5px]`) in new code. Cut text with `<Truncate>` (never a bare `truncate` /
`line-clamp-*` on user data): one line truncates, `lines={2|3}` clamps notes and descriptions (§5).
Balance headings. Text inputs render at 16px on touch automatically (iOS zoom guard).
**Display scale** (Settings, 80–125 %: the root font size) scales every rem length — widths, heights, gaps —
while the type scale above is px and stays its size. A box that must hold its text is never a fixed rem width
(a `min-w` that grows, or `em`, which follows the text); a length that must match the text or a row is measured,
never a pixel constant beside rem rows; parts that must line up (a switch's thumb in its track) share one unit.
The owner's screenshots of the item screen (27.11.2026) — the wheel showing 18 : 20 for 14:15, the date pill
running into the time pill — are what the harness shows at 80 %; `scripts/audit-item-screen.mjs` checks the item
screen at 80 / 100 / 125 %.

---

## 4. Space, shape, elevation

**Spacing scale:** 4 · 6 · 8 · 10 · 12 · 16 · 20 · 24 px (`1 · 1.5 · 2 · 2.5 · 3 · 4 · 5 · 6`).
Siblings are spaced with `gap-*` on a flex/grid parent, not margins.

| Where | Value |
|---|---|
| Page gutter | 16px phone · 24px `sm` · 32px `lg` (`PageContainer`) |
| Card padding | `p-4` phone, `sm:p-5`; a tile in a grid stays `p-4`, a cover tile is its picture's edge |
| Gap between cards | `gap-3` phone, `sm:gap-4`, `2xl:gap-5` |
| Gap between page sections | `gap-5` / `space-y-5` (`sm:gap-6`) |
| Card header → body | `mb-3` |
| Row padding | `px-3`, min height 44px (40px dense lists with a mouse); a phone's task row: §5 "The phone's task row" |

**Radii** (Tailwind names): `rounded-control` 14 (small boxes, nav items) · `rounded-input` 14 (fields, lists) ·
`rounded-row` 16 (list rows, sheet rows) · `rounded-menu` 24 (menus, floating panels) · `rounded-card` 26 (cards, panels,
dialogs) · `rounded-sheet` 34 (phone sheet top corners) · `rounded-full` (buttons, icon buttons, pills, chips, badges,
avatars, tabs). Thumbnails 6–8px. An inner corner is rounder than nothing and tighter than what it sits in.

**The Apple look** (the owner, 25.12.2026: "Continue on other parts other visual things to make more apple loook all around
the app"; what follows is the lead's design, shown to the owner in pictures first):
- **What floats over the page is blurred glass**: the phone's tab bar and the group of icons
  in its header, menus, lists, small panels and messages — all one class, `.glass` (`--glass*` colours; `.menu` has it built
  in). Where the device asks for less see-through or more contrast it is solid too.
  Bars are the clearest (`--glass`), menus and lists thicker (`--glass-menu`), and a panel to read in (the bell's list, a
  calendar, a hint, a message) lets only a breath through (`.glass-text`): colours behind it never sit under its words.
- **Every card and popup is a pane of glass** (owner, 26.12.2026: "Make framrs more modern", then "B · Glass" out of three
  pictures; the details are the lead's): lit from above, a line of light along its top edge, a hair of an edge around it, no
  grey outline, in both themes. `.card` / `.card-interactive` have it, `.panel-pane` is the same for a popup or a drawer
  (`ModalShell`, `SideDrawer`), all from the `--pane-*` / `--panel-*` values in `index.css`.
  - A card is see-through but **never blurred**: a blur per card makes a phone's scrolling heavy. The colour behind it is the
    page's (`.page-ground` on the shell: the accent, violet and teal glowing softly over the canvas); it stands still, so
    never put it on what scrolls. A popup lets nothing through.
  - `bg-surface`, `bg-surface-2` and `bg-surface-hover` take their ground from where they stand (`--box*`): on the page as
    before, inside a pane see-through and a light tint. What sticks, floats or is lifted over other content is solid by itself
    (`sticky`, `absolute`, `fixed`, `shadow-menu` beside `bg-surface`); where the code can't say so, use `.bg-pane-solid` (a
    row that slides over its action). These are values, never background rules: a hover, a tone or a chosen colour must win.
  - Text on a pane keeps 4.5 : 1. After a change to the panes or the glows measure it on real screens, top left most of all.
- **No thin borders** on a button, a field, a chip or a box with a colour of its own: it is told apart by its colour.
- **A box inside a card or a popup is `.group-box`**, as the iPhone's grouped lists: a soft tint instead of a line around it;
  in another box it tints once more. A list of places or settings (the phone's More) is such groups on a sheet, each row
  with its icon on a colour (`.tint-tile`). The item screen's groups are `.group-pane`: solid, they hide the mark behind them.
- **A yes/no is a switch, ticking things in a list is a round tick**: `<SwitchLine>`, or a checkbox (its look is one rule in
  `index.css`).
- **Words on a tint are `text-fg-2` or darker** (an unselected tab, a count in a pill): `text-fg-muted` there is under 4.5 : 1.
- **A glass element that must stay put while the page slides carries its `vt-pin-*` itself** (a named element around it would
  cut its blur off from the page).
- **One look for a choice**: a row of pills where one is always on (a page's or a card's tabs, a filter with "All") is
  `<TabTrack>` around `.pill-tab`s and looks and moves like the glass switch; a pill outside a track is a filter chip that
  switches by itself (blue when on). 2–5 short choices in a form are a `SegmentedControl`.
- **Art behind a header never shows through its controls** (`data-over-art`): their tint lies on the card's own colour.

**Elevation:** `shadow-card` (resting cards) · `shadow-card-hover` (interactive card hover) ·
`shadow-menu` (menus, popups, drawers) · `shadow-float` (small floating controls). Dark mode uses
deeper, darker shadows automatically. Never stack border + heavy shadow + tinted background on one element.

**Layers** (`z-*` classes / CSS vars): `chrome` 40 (phone header, tab bar, the phone's docked request
composer) · `drawer` 50 (side drawers) · `sheet` 60 (free since the Games page's Stats list became a `SideDrawer`;
`ModalShell` sheets sit on the modal layer) · `popover` 70 (`.menu`, popovers) · `modal` 100 (+10 per
stacked popup, from the host's depth) · `float` 150 (the floating request composer and its pick
highlight: above popups so it stays usable while one is open) · `confirm` 200 · `toast` 300 (toasts,
the offline banner). Never hard-code `z-[999]`.

---

## 5. Components

Use the React primitive when one exists; the CSS class is for places a component can't be used.

| Need | Use |
|---|---|
| A panel | `<Card>` (`.card`, renders a `<section>`, `p-4 sm:p-5` unless `padded={false}`), interactive `<Card as="button" interactive>` (`.card-interactive`; an entity popup opened by pressing it grows out of it, §7) |
| A cover in a grid | `<CoverTile title line cover aspect coverTip>` + `<CoverBand>` (`shared/ui/CoverTile.tsx`, imported by its path) — a rounded box with the picture and what sits on it, the title and one line under it: Media's posters (`PosterTile`, 2:3) and the Games library (`GameTile`, 3:4). Its cover is a popup's origin (§7) unless `popupOrigin={false}` |
| A long list of covers (Games' and Media's libraries) | the bar's parts in `shared/components/ListBar.tsx` (`ListSearch` with "/" and Escape — Media's box, `MediaSearch`, is it with the last searches —, the choices' look `LIST_PICK`, `FiltersButton`), the filters in `FilterSheet` + `FilterChips` (`shared/components/FilterSheet.tsx`: a count on each chip, they act at once, "Show N" only closes), and in the page only the rows around the screen: `useGridWindow` with `useScreenScroll` (`shared/list/`; every row one height, no `.scroll-rise`) |
| Card heading | `<CardHeader title icon subtitle action />`, dense: `variant="label"`; `wrap` lets a long title/subtitle wrap (and the action drop below it on a phone) instead of being cut off — use it wherever the text is user data (a routine name) or a sentence that must be read |
| Eyebrow label | `<SectionLabel>` (`.section-label`) |
| Buttons | `<Button variant="primary|secondary|ghost|danger" size="md|sm" icon loading block tip>` — default `secondary`; `sm` is 36px with a mouse, 44px on touch (`.btn-*`, `.btn-sm`); `tip` is the full description of a short button (its `title` and accessible name); an `icon` with a `tip` and no words is a square button |
| Icon-only button | `<IconButton label="…" bordered?>` (label is required: it's the accessible name and the hover `title`; `.icon-btn`, `.icon-btn-bordered`) |
| A short button's description on touch | nothing to add: `app/longPressTips.ts` (one listener, loaded in idle time) shows, while a finger rests on a control (575 ms) — a button, link, label, tab, chip or menu line — its nearest `data-tip` or `title`, else its accessible name, in a bubble; that press does not tap, a quick tap still taps, a key ends a held press, and a text field (input, textarea, select, contenteditable) or a thing with a press and hold of its own (`data-hold`: a cover of the media library, held to select it) is never touched. Give a short label its words: `Button tip`, `IconButton label`, a `SegmentedControl` option's `tip`, a chip's `tip`, a plain button's `title` |
| KPI tile | `<StatTile label value unit hint change icon tone onClick inset />` — `change` sits on the number's line after the unit (the weekly report's "↗ +55 %", a tone); `inset` is a compact recessed tile inside a card (`bg-surface-2`, no border or shadow, a `text-lead` number), never a card in a card; a whole-number `value` counts up (`AnimatedNumber`, §7) — pass `ready={false}` while a read it depends on is out, never a placeholder number |
| Page frame | `<PageContainer width="narrow|wide|full">` (caps `max-w-3xl` · `max-w-[135rem]`, the default = the widest board · none; `@container/page`) + `<PageHeader title subtitle actions showTitle>{tabs}</PageHeader>` |
| Page layout | `<PageBoard sections layout />` (§6.3) |
| Page header art | `<PageHeader art={<XHeroArt />}>` — the page's drawing behind its header band; Home: `<PageHeroArt>` in its first card (§6.5) |
| Status | `<ToneDot>` / `<TonePill>` / `data-tone` |
| Empty state | `<EmptyState icon title description action bordered />` |
| Loading | `<Skeleton>` / `<SkeletonText>` / `<SkeletonCard>` copying the real geometry; `<KeepRoom ids loading skeleton first remember>` around a part whose data comes in on its own (it keeps the room the part took last time, §5; `as="span"` inside a button); `<SkeletonTab>` as a lazy tab's Suspense fallback |
| A failed read | Nothing to add: `ReadTrouble` (`app/shell/`) shows one line over the page while a read of the owner's data on it failed with nothing to show instead — "Some data didn't load. What looks empty may not be." with Try again. While the server gives no answer at all it says "No answer from the server." (with taps kept: "No answer · 1 change kept."), looks again by itself and is the only message. Where the whole page is one list, its own "Couldn't load …" with Try again stands there too |
| List row | `<ListRow leading title subtitle meta trailing onClick />` (`.row`, `.row-interactive`) |
| An ordered list (the owner's order) | `<DragReorderList ids onMove label nameOf as layout disabled>` + `useDragReorderRow(id, { handle })` + `<ReorderControls>` (`shared/ui/dragReorder/`), saved through `useOrderSave` (`shared/hooks/`) — the one drag to reorder (owner, 25.11.2026: "Yes, all lists"); see "Drag to reorder" below |
| On / off | `<Switch on onChange label size>` (`shared/ui`): the accent track when on; `md` keeps a 44px row of its own, `sm` sits in a row that is already the target (the item screen's All-day), `xs` in a row of small text |
| A yes/no with its words | `<SwitchLine on onChange label dense tip>` (`shared/ui`): the words, then the switch; the whole line switches it. On a line of its own the switch stands at the right edge, in a row of controls after its words; `dense` is the small one |
| Tick a choice | `<Checkbox checked onChange label tip tint mark>` (`shared/ui`): a round tick with its word, only for things ticked in a list or a key (a yes/no is `SwitchLine`), the whole label the target — 36px, no 44px step on touch; the accent, or a category tint (`tint`, §2.5) when the box is the key to that colour, and `mark` the emoji before the word when it is the key to that emoji (Personal → Month's kinds; not read aloud) |
| Copy something | `<CopyButton text label>` or with words; in a page's first download `<CopyLater>` (§7 "Finishing touches") |
| Text tabs (2–5 views) | `<SegmentedControl>` (`.seg` / `.seg-btn`), the glass switch (§7 "Shared controls"); `size="xs"` is a 28px pill row for a compact popup header (This day \| All days); `fit` sizes each segment to its own label, with tighter sides at every size (`.seg-fit`), instead of equal shares (five views with one long name on a phone: Developer → AI; six with three counts: AI → Learned), `label` names the group for screen readers; an option may be `disabled` (dimmed, not pickable: say why in a line beside the control, since a disabled button shows no tip on touch — the Test bench's Thinking → Off on a model that always thinks) |
| A page's own tabs as pills | `<PageTabs label tabs value onChange follow>` (`shared/components/PageTabs.tsx`): Training, Books, Settings, Developer; `follow` keeps the lit pill in sight on a phone |
| Sub-views of a tab | `SegmentedControl size="sm"` at the right end of the page's tab row (own row with the page actions below `lg`), value in `?view=` — Training Log / Library |
| Filter tabs with counts | `.pill-tab` + `.count-badge`, horizontally scrollable row (`.scroll-x`); one choice of several (a page's or a card's tabs): the row is `<TabTrack>` (`shared/components`) |
| Inputs | `.input`, `.select`, `.field-label` above; focus = accent border + soft halo, no outline. `.input-sm` (with `.input`/`.select`): 32px on every pointer, for a compact sheet's rows. `.input-xs` (with `.input`): 24px on every pointer, for a field inside a glance tile's screen (the Money converter). `.input-bare`: a field whose text is the content (the Add sheet's title) — no box, an accent underline only while focused |
| Chips / tags | `.chip`; counts `.count-badge`. `.chip` / `.tone-pill` never grow past their box (put the label in `<Truncate>`) |
| Text that may not fit | `<Truncate lines as reveal fullText>` (`lines` 1–3, `reveal` auto\|popover\|more\|none) — cuts only when needed; adds a `title` and a mouse tooltip after 400ms. Outside a tappable element a tap, click or Enter opens a bubble (one line) or an in-place More / Less (2–3 lines); inside a tappable row only the hover tooltip. Text that fits costs one render and no listeners. The bubble (`TruncateBubble`) exists only while open and renders through Headless UI's `Portal`, so inside a popup it counts as part of the dialog; Esc and a press elsewhere close only the bubble. On `h2`–`h4` the button role goes on an inner span. `useIsTruncated` / `useTruncatedElement(ref, lines, textKey, nodeKey)` share one ResizeObserver; `node scripts/audit-text-overflow.mjs --static` lists bare `truncate` / `line-clamp` sites |
| "a · b · c" meta lines | `<MetaLine items={[…]} />` — each fact (and its dot) is unbreakable, so a phone wraps between facts ("518 kcal · 50g protein ·" / "4g fiber"), never inside one ("4g" / "fiber"). Falsy items are skipped; items are short facts, never free user text. Prefer it over `.join(' · ')` for any macro / stats / "last done" line |
| A number a tap changes | `<Rolling of={date}>{text}</Rolling>`: only the digits that changed roll (§7 "Shared controls") |
| A progress bar's filled part | `.bar-fill` + `style={{ width }}`: it eases to its new length |
| Counting number | `<AnimatedNumber value decimals format ready>` (tabular; counts on first appearance and on a real change) |
| Progress ring | `<ProgressRing value size stroke color ready ghost ghostColor>` (sweeps with "More"); `ghost` is a lighter arc (40 %) behind the value for what is still to come — Food's planned meals |
| Menus | Headless UI `Menu` with `.menu` / `.menu-item` / `.menu-sep` / `.menu-label` |
| Explain a term | `<InfoBubble label>` (`shared/components`) — the ⓘ popover; never a hand-rolled tooltip. `<HelpTip label>` is the same ⓘ, which also opens on hover |
| Detail on demand (W5 peek) | `<HoverPeek trigger label? panelClassName>` (`shared/components`) — a button whose panel opens on hover with a mouse (and stays while the pointer moves into it), on tap, click or Enter; Esc or a press elsewhere closes. The panel renders only while open, through Headless UI's `Portal`. A value that opens one wears a dotted underline (Food's macro totals) |
| Contain a render crash | `<ErrorBoundary label action>` around surfaces whose data shape isn't guaranteed |
| Dates and times | `DateInput`, `DateTimeInput`, `TimeInput`, `DateNav` (‹ day ›, tap the day to pick), `WindowChips` (season chips) in `shared/components`: the one date picker (§3) |
| Scrolling strips | `.scroll-x` (no scrollbar on touch, a thin one with a mouse) / `.scroll-y` (thin), `.snap-x-mandatory` + `snap-start` children. A strip of cards or pictures is a `<PagedStrip noun>` (`shared/ui/ScrollPager.tsx`, imported by its path): round ‹ › over its edges on a mouse or trackpad, visible only while there is more that way (at an end still mounted, aria-disabled, so the focus stays) — a mouse without a sideways wheel can't swipe (owner, 24.11.2026). A chip or tab row may be `.scroll-x` (its thin bar shows with a mouse). Nothing hides its bar without the buttons (`verify-scroll-pager`) |
| Swipe a row to act (217: the notification center's archive) | `useSwipeAction(onCommit)` (`shared/hooks/useSwipeAction.ts`) on the row: touch and pen only, left past a third of the row (at most 96px) arms it — the layer behind shows the action's icon and word, tinted with its tone (`tone-soft tone-text`) once armed —, letting go there slides the row out and runs it (at once with Reduce Motion); short of it the row springs back; the click that ends a swipe is swallowed. The same action is always a visible button on the row (mouse, keyboard). Different from `useSwipeToReveal` (a delete button revealed, then tapped) |
| A list of server notices (the notification center) | `NotificationList` (`features/notifications`): tabs Unread n · Archive (`SegmentedControl size="sm" fit`), a `Type` field list (`FieldSelect`), Read all; rows grouped by day under a `text-micro uppercase` heading (Today, Yesterday, `DD.MM.YYYY`), each with its kind's icon in a 32px `rounded-control` tile with its tone (`tone-soft tone-text`), the title (up to two lines) and its time `HH:MM` beside it, the detail under it; a film's 32×48 poster takes the icon tile's place (hidden when it fails to load); labels that don't fit a phone become icons with their tip (`@container`). On the page the day groups sit under type headings (21.12.2026): a `.row` button with a chevron, the type in `text-ui font-semibold` and a `.count-badge`, ⚙ (`IconButton size="sm"`, `Settings2`) beside it, a hairline between types; the drop-down's rows start their detail line with the type (`font-medium text-fg-2`); a film or TV notice opens (chevron) into an inset tile under its row (`NoticeMediaPanel`: `bg-surface-2 rounded-row`, its parts side by side from 36rem of its own width) |
| Pages side by side (a glance tile) | `<ScrollPager track noun="screen" paged placement="inline">` around the dots: ‹ › 16px tall, 14px wide on a mouse or trackpad, dimmed (aria-disabled) at an end, ←/→ on them; touch keeps its swipe |
| Press feedback on a custom tappable | `.press-feedback` |
| Keyboard hint | `.kbd` (`⌘K`) |
| Popups | §8 |

`.scroll-fade-x` is a deliberate no-op (the edge fade was removed on request); don't add new uses.

**Button rules.** One primary per view (the action the screen exists for). Secondary for everything
else; ghost for tertiary/inline actions; danger only for the final destructive step (inside a
confirm). Never "OK"/"Submit". A button that starts async work shows `loading` and its hook shows
the result toast (§10).

**Short buttons** (owner, 24.11.2026: "Button names should be short!!!! An icon, a symbol, an image, a
small text but not the whole description … If you need the description; show it when mouse is on it"; app-wide). A button —
a `Button`, a plain button, a menu line, a chip, a segment — is an icon, a symbol or 1–2 words; the full description is its
tooltip and accessible name, starting with the button's own word ("Sell" → "Sell or give away"), and a long press shows it on
touch. Keep one word beside the icon where the icon alone is unclear ("Accessory", "To sell", "Chain"). A count follows a "·"
("Save · 3"). Example (Shop → Owned): "+ Add something I own" → `<Button variant="primary" icon={<Plus />} tip="Add something I
own or had (the switch is inside)" />`; "Sort: Newest first" → ⇅ Newest; "Mine · Sold or gone · All" → `options={[…, { value:
'gone', label: 'Gone', tip: 'Gone — sold or gone' }]}`. A disclosure's summary of what is folded, a sentence's own link and a
chip that is its data are not labels (`scripts/verify-short-buttons.mjs` names each exception and its reason; it reads every
button in `src`).

**Card anatomy.** `CardHeader` (icon chip · title · subtitle · right action) → body → optional footer
row separated by `border-t border-line pt-3`. Link-outs in a header are `text-accent-600 text-meta
font-semibold` with a `ChevronRight` 14px. A card that opens something is `interactive` and shows a
faint chevron.

**Empty / error / loading.** Every async surface renders all three. Loading copies the final
geometry (no spinners in content areas). Empty says what goes here and offers the one action that
fills it. Errors say what failed and offer a retry; render-time crashes are caught by `ErrorBoundary`.

**Nothing moves when data lands** (owner, 07.11.2026: "Detect and fix layout shifts!"). A layout
shift is drawn content moving because something above it changed size; the browser counts it (CLS).
How much room a part takes is the owner's data — a busy day or an empty one, an overdue count or none —
so a loading copy sized for one account moves every other: a skeleton taller than its content is as bad
as a shorter one.
- Reserve only what every outcome shows: Work's done and active counts, Projects' status switch, the
  brief's tasks and food lines and its schedule line until 22:00 (`briefRules.alwaysShown` — from 22:00
  the schedule shows only with something still to come), a Health tile's first line and Aim, Training's
  recovery line. A part that only some data shows (Work's overdue count, Projects' area switch,
  Football's filter, Books' Reading now, the muscle watch, a missed session) keeps no room on a first
  visit.
- After that the device remembers what each part looked like when its data last landed — a height, a
  count, whether a row was there — and the next loading copy keeps that room
  (`shared/hooks/useLayoutMemory.ts`: one localStorage entry of numbers and flags, cleared at sign-out):
  `<KeepRoom>` for a part, `useRememberedFlag` / `useRememberedCount` for a row or a count. Daily's list
  keeps its height per day (today: else the last today's; else about an empty day's), a phone's lower rows and Home's folded
  day each under keys of their own; a list that was opened is not the next visit's room when that starts folded. The memory learns
  only from an answered read (`ready` is `!isLoading && !isError`; KeepRoom's `remember={false}` on a
  failure): a failed read is never "nothing there" — nor is a read paused offline (the Diary learns a day
  only when its reads really answered). Its keys are the app's own and short (at most 100
  characters, never a raw URL value); the least recently used go first. It holds 120 entries for the whole
  app: a family of keys with one entry per day says how many days it keeps (`boundLayouts(prefix, keep)`
  after remembering — the Diary's kept lines keep the last 8 days), so it never pushes other pages out.
- Each part shows as its own reads land, with room kept for the parts still coming; nothing waits for
  another part's reads (the brief's sections, Training Next's lines). Lines that come with a later read
  keep their own room the same way: the Diary's rows show on the day's reads, and each "than usual" line
  and highlight that needs the weeks before lands in the line the device remembers that day took
  (`diary/usualRoom.ts`: one number per day; a day seen for the first time goes by the day that landed
  last, as `KeepRoom` goes by any day's height). Where that guess is wrong, what has to move in the list
  — and what sits under it — glides there instead of jumping (§7, `useLateGlide`) — a transform, never a delay. A part waits for all of its own
  reads when they make one order or one card: the day's list (tasks, slots and repeats in time order —
  the open wishes and this week's undated tasks are bands of their own, each with its remembered room), a
  project card, Games' shelves (three libraries), Health's ranked insights. Data from an outside service
  (weather, rates, ESPN, Google's events) fills in where it is. Once drawn, a part keeps its content
  through later reads; its loading copy is for its first answer only (Daily's list after a delete).
- A failed read is one compact line with Try again, never kept room and never an answer — no "No
  results", no zero, no empty day, and no loading copy that stays (the brief's tasks, Food's day); the
  room comes back while it is tried again (Football).
- A skeleton copies the loaded grid and row heights. A lazy tab's fallback is `<SkeletonTab>` (a
  screen of room) and a lazy sheet's its body at its size — never a 0px placeholder.
- A loading branch and the loaded branch of one element are keyed apart (`GlanceCarousel`).
- A label whose text changes on a switch has one width (Daily's date: `w-[calc(7.9em+0.5rem)]`, the widest day and its button's own `px-1`).
- Never hide content or add a delay to cover a shift.
Check: `node scripts/audit-cls.mjs --harness scripts/harness --slow 800 --tabs --data seed,light,empty`
— every data shape, never worse than before the change; `--revisit` measures the next visit, which the
memory should bring to ≤ 0.1 per page and tab switch; `--at HH:MM` sets the page's clock, for a part that
follows the hour (the brief's schedule at night) — and `scripts/verify-layout-shift.cjs`. The harness
answers every read after the same hold, so several parts often land in one frame: a first visit's number
varies from run to run, so compare a few runs, not one.

**Icons.** `lucide-react` only. 16px inside buttons and rows, 18px in icon buttons, 20px in nav,
22px in the phone tab bar; `strokeWidth` 2 (1.8–1.9 in the phone chrome). Icons are `aria-hidden` next to a
text label. Emoji are allowed only as user-facing *content* (a meal slot, a season chip), never as
UI chrome or section markers. **One exception, by the owner's word:** Personal → Month's kinds are marked by an
emoji (owner, 11.12.2026: "Also, only dots is not helpful, small emojis please and better naming.") — 📋 Tasks,
🏋️ Training, 🗓️ Plans, 🎬 / 📺 Media (a film / an episode), 💸 Money (`monthLines.MONTH_KIND`): before each line under a
date, as the phone's marks in a day (the owner's choice "Emoji marks": "For example 🏋️ 📺 💸 in each day, without
names"), before each checkbox's word (`Checkbox mark`, the key) and in the picked day's What happened rows. They are
never read aloud (the day's accessible name says every name in words). The same list, Personal → Diary's What happened
(`HappenedList`, one component), marks every row by an emoji too (the auto diary's brief, 12.12.2026 — a lead's
decision, not the owner's words): the Month's emoji for its kinds, and one per Diary kind (`diaryTimeline.DIARY_MARK`:
😴 sleep, ❤️ health, ⚖️ weight, 🏃 a Watch workout, 💊 supplements, 💼 work, 🍽️ a meal, 📖 reading, 🎮 a game, ✅ done,
✖️ not done), each with its words read aloud in its place. Emoji marks go nowhere else.

---

### One look per job

Owner, 26.12.2026: "Also seek for same thing with different visuals they should look identical in order to have consistency
all around the app", then "Look for more and fix them all". A job in the left column is drawn by the component in the middle,
on every page. A new screen uses it; a look of its own needs the owner's word (written here, with the reason).

| Job | Drawn by | So |
|---|---|---|
| A task in a list | the Personal list's row (`DayAgendaRows` / `ToDoItem`), on a phone in its lower form (below) | one tap on the ring is done; the other status steps stand in ⋯ |
| A card's figures at a glance, on a phone | `cellKit.Cell`'s line | icon, name, one or two key figures, ⌄; a tap opens the whole card in place |
| Save, Cancel, Delete in a popup | `FormFooter` | a bin on the left; Cancel (ghost) and the one main button on the right; content-sized on a phone too |
| Filters | `FiltersButton` → `FilterSheet` | an icon with the number that is on; a tap opens the sheet |
| The order of a list | `SortPick` (`components/ListBar.tsx`) | ⇅ and the order's name |
| Search over a list | `ListSearch` | magnifier in front, × to clear, "/" |
| Opens and closes in place | `FoldArrow` (`CollapsibleCard` for a card) | ⌄ closed, ⌃ open, at the right end; › only opens another page or popup |
| Your rating | `StarRating` | five stars in halves, "8/10"; under a cover ★ and the number out of 10 |
| Where a film, game or book stands | `CoverMark` | a round icon in the status's tone on the cover |
| How far back | the glass switch with `periodWord` | "7 days", "30 days", "90 days", "1 year"; a list with the same words from six choices on |
| Taking a row away | ⋯ (`RowMenu`) from two actions on; else `DeleteButton` or `TakeOffButton` | a bin deletes the thing, × only takes it off this list |
| Type a line and add it | `AddLine` | a field and a round +; other ways in stand before the + |
| A number with its name | `StatTile` (`inset` inside a card) | name over number, one short line under it; a streak is `star` (§2.4), never green |
| Something didn't load | `FailedRead` | one line and Try again, with the reason and Copy where there is one |
| A number with − and + | `Stepper` | typed too, its unit in the box; `autoFocus` when it is a new thing's first field |
| The chosen day and today | `dayCircle` / `dayMark` | chosen: a filled circle in the text colour; today: the accent on its soft circle (as the date picker, §3); a week is a `DayStrip`; a public holiday's number is red (`tone-text`, danger), as on a Norwegian calendar — only a number, never a status |
| A card's heading | `CardHeader` | the title; small capitals (`section-label`) name a part inside a card or a popup |
| The way from a heading to its page | `HeadingLink` | the page's own name and ›: "Food ›" |
| The name over a form field | `.field-label` | small capitals, above the field |
| The rest of a list | `ShowAll` · `ShowMore` (pages) | "All · 12" / "Fewer" · "More · 40" |
| Nothing here | `EmptyState` for a page, `EmptyLine` inside a card or popup | a box with an icon · one quiet line with its action |
| Something else that is busy | `Spinner` (`shared/ui`) | the same turning ring, in the text's own colour; a refresh turns its own arrows |
| A button that is working | `Button loading` | its words stay, the spinner covers them |
| Ask for the newest | `RefreshButton` | an icon without a box; it turns |
| ⋯ | `RowMenu`, or `MoreButton` in a menu of its own (`ui/RowMenu.tsx`) | one size, one grey |
| From one title to the next in a popup | `TitleSteps` | "3 / 28" and ‹ › in one pill beside × |
| Edit · explain a word | `Pencil` · `HelpTip` / `InfoBubble` (ⓘ) | never another pencil, never "?" |
| A count beside a heading | `.count-badge` | the number alone |
| How far something is | `ProgressBar` | one bar, 6 px; `mark` is a short line over it to compare with (a goal's even pace today) |

The words for the same act (§11): a popup is titled "New X" or "Edit X"; its button says "Add" or "Save". "Delete" ends a
thing, "Remove" only takes it off a list.

`verify-one-look` keeps these: no second look comes back by hand.

**The phone's task row** (owner, 26.12.2026: "B both", out of pictures; `useBreakpoint() === 'phone'`, sideways too). One
geometry for every list a task is a row of, from `todo/phoneRow.ts`:

- The ring stands on the title's first line, its left edge under the heading's first letter (`PHONE_LIST`: the list reaches
  12px into the card's 16px padding); the ⋯ ends at the card's margin. Both take less width than a 44px box (40 and 35px) and
  are tapped over the row's whole height, 46px with one line of facts. Rows have no gap and no line between them.
- The ring says the priority: `Tick mark={priorityMark(task)}` — the tone on the ring, its word in the ring's name and tip
  ("Mark as done, High priority"). A colour alone never says it, and the dot beside the title goes.
- The pills become one line of words, each in its tone, a "·" between them: `.pill-line` around the same `TonePill`s.
- A time column in front is 54px from the heading's left edge: start, "–end" with an overlap's ⚠ beside it, the slot's colour
  as a line; the list sets `--tick-w: 36px`.
- Boxes stay boxes elsewhere: a board card, a popup's facts, a laptop's row keep the pills and the dot.

### Drag to reorder (every list the owner orders)

One shared component (`src/shared/ui/dragReorder/`, built for the Media Queue, PR #651), never a list's own drag:

- **How a drag starts:** a mouse once it moves 6px (a click stays a click); a finger holds 250ms, then drags (a swipe still scrolls: the row is `touch-pan-y`). Never from a row's controls (`data-no-drag` on its buttons, fields, selects) nor from a menu it opened (a portal). Alt+↑ / Alt+↓ on a row's control moves it one place, never while typing in a field.
- **While dragging:** the drop target is the row under the pointer (between rows: the nearest centre — a tall card's own centre is far from the finger); the row follows the pointer, the rows between step aside (CSS 150ms, off under Reduce Motion) and every row shows the number it gets (`row.place + 1`); the page scrolls only in the outer 12% (`EDGE_SCROLL`); a list layout keeps the row inside the list.
- **Rows:** a row drags by itself (`rowProps`, `rowClassName`). A card whose body has fields, tables or links of its own drags by a handle (`{ handle: true }` → `handleProps`, `handleClassName`: a project's phase and block by their header, a table column's form row by its top line, a Games queue row by its grip). Cards in columns (a project's phases) use `layout="grid"`: the card moves freely, the others stay, the numbers say where it lands.
- **The keyboard and menu fallback stays:** `<ReorderControls>` puts ↑ ↓ in the row from a container width (`@container`, `wide="26rem"|"30rem"`) and Up / Down (Top on long lists) in ⋯ below it, where the arrows would squeeze the title. A ⋯ with lines of its own (a phase's, a block's) lists Move up / Move down itself.
- **Saving:** each list keeps its own order write, called through `useOrderSave` (`useMutationWithFeedback` inside): shown at once, moves during a save wait and only the newest order is sent, a refused save puts back the last saved order. A form's list (a table's columns) only changes the form; its Save stores it.
- **Code size:** `@dnd-kit/core` is ~12 kB; a list that is not the page's main content loads it as a `lazyPart` (Media's Queue, Books' Up next, Settings → Food's Quick guess editor) and shows the same rows without it until it lands.
- Lists that have it: Media → Queue; Books → Up next, Kobo menu order; Food → Quick guesses; Projects → phases, blocks, a table's columns; Games → Play queue; Goals. Not To-do items: no order write exists for them (25.11.2026). `verify-drag-reorder` checks the shared part and each list.

## 6. Layout

### 6.1 Breakpoints and shells

| Layout | Width | Shell |
|---|---|---|
| **Phone** | < 768px, *or* a landscape phone (`(pointer: coarse) and (max-height: 499px)`) | Glass header, 56px (52px below 640px) — logo + title + search + AI + requests + avatar; hides on scroll-down — content, flat glass bottom tab bar (64px + safe area) with the primary tabs (at most 5) + More |
| **Tablet / laptop** | 768–1279px | Fixed 68px icon rail (not collapsible) + 64px top bar on the canvas + content |
| **Desktop** | ≥ 1280px | Full sidebar (232px) with labels and groups + top bar + content; a footer toggle folds it to the 68px rail (saved; a page flagged `collapseSidebar` opens folded) |

`useBreakpoint()` (`src/shared/hooks/useBreakpoint.ts`) returns `'phone' | 'tablet' | 'desktop'`.
Prefer CSS (`md:`, `xl:`, container queries) for styling; use the hook only when the *structure*
differs. An arbitrary viewport variant (`min-[…]:` / `max-[…]:`) takes **px only**: the screens are
px, and Tailwind 3 drops every `min-[…]`/`max-[…]` in the build once one of them uses rem (a
"mixed units" warning in the build log).

**Navigation** is defined once in `src/app/navigation.ts` — sidebar, shell titles, phone tab bar,
More sheet and the command bar all read that registry. Adding a page = one entry there (label, path,
icon, group, `tab` slot or `more`; optional `parent` for a sub-page with no row of its own, `match` (`/projects/*` lights the entry on every path under it — a detail page's own address),
`fullHeight`, `collapseSidebar`, `moreFirst`, `keywords`) plus its route in `router.tsx`. Never hand-write a nav list in a component.

**The document never scrolls.** `<main>` is the one scroll container (pull-to-refresh, scroll
restore and the glass chrome depend on it). Pages must not create their own full-height scroller;
the exception would be a page flagged `fullHeight` in the registry, whose wrapper gets `h-full` — none is
today (Games was until 24.12.2026). Header height `--app-header-h`, tab bar `--app-tabbar-h`, sidebar `--app-sidebar-w`
(also Tailwind spacing names: `h-header`, `h-tabbar`, `w-sidebar`) — offsets use the variables, with
safe areas composed in `calc()` (e.g. `pb-[calc(var(--app-tabbar-h)+env(safe-area-inset-bottom)+16px)]`
on `<main>`), never magic numbers. `--ios-viewport-gap` (`app/iosViewportFix.ts`) corrects the
installed iOS PWA's short viewport; phone tab bars sit at `bottom: calc(-1 * var(--ios-viewport-gap))`.
Back restores a page's scroll offset once the page is tall enough (`restoreScroll` in `AppShell`: a
PageBoard lays out in a second pass, so one `scrollTo` was clamped to the top), and a page that folds
the sidebar is drawn folded from its first frame (`selectSidebarCollapsed(routeFolds)`).

Games is in the app's own look since 24.12.2026 (the owner's pick "C"): the frame, the Library, the Queue and the Fix tab
are these primitives, and a game opens in a popup like Media's; Stats and IGDB followed on 25.12.2026 and the page's own
stylesheet is gone. See `docs/features/games.md`.

### 6.2 Page anatomy

```tsx
<PageContainer>
  <PageHeader title="Food" subtitle="Tuesday 15.09.2026" actions={<Button variant="primary">Log food</Button>}>
    <SegmentedControl … />            {/* optional view switcher */}
  </PageHeader>
  <PageBoard sections={…} layout={…} />
</PageContainer>
```

The shell (top bar from 768px, phone header below) is the ONLY visible page name. `PageHeader`'s
`title` is a screen-reader-only h1 at every width; pass `showTitle` only when the title is content
rather than the route name (Daily's date nav). With no visible title or subtitle, children (left) and
actions (right) share the first row — no empty line. Don't add a tagline subtitle; it costs a line.
`cx` is a plain join (not tailwind-merge): override `mb-3 sm:mb-4` with both prefixes or `!mb-*`.

### 6.3 Grids

- **Pages (PageBoard):** main ≤ 56rem + fixed 24rem side tracks; steps on the page's own width
  (< 60 / 60–100 / 100–128 / ≥ 128rem → 1 / 2 / 3 / 4 tracks); per-step layout of stacks, `span` for
  wide items, `sticky` for short side columns, `rows` for cards that must line up across tracks;
  `useBoardStep()` inside a section. Tiles keep fixed positions because widths never depend on
  content. `PageContainer` is `@container/page` —
  `@[56rem]/page:` queries the page width.
  - `lead: n` puts side tracks before main (a left rail). Optional sections go in the last track.
  - `early: true` on a step whose main is lowered starts it as soon as main at its cap and the step's
    side tracks fit (`stepStartRem`; a 42rem main: three tracks from 92rem, four from 117rem) instead of
    at the page's 100 / 128rem, so it never leaves room for another track empty (Training's Program at
    1795 left 26.7rem). PageBoard steps such a board with `boardStepForWidth`; `boardWidthRem` gives no
    header cap over it.
  - A `sticky` column pins only while it fits the scroll area (`StickyStack` in `PageBoard.tsx`
    re-checks on resize); a taller one scrolls with the page.
  - **Every page's header band is the page's own width, and its controls are one size** (owner, 23.11.2026:
    "Every page should have same size! … all same aligned. Using the width same in every page"). Root cause of
    the different widths: five pages capped their header to their boards — Developer, Settings and Personal
    to `sectionsWidthRem`, Projects to `projectsHeaderCapRem`, Work to `workHeaderCapRem` — while the others
    filled the container, so at 2450px the band was 1696px on Developer, 1088px on Projects and 2096px on
    the rest. The caps and their helpers are gone (`sectionsWidthRem`, `projectsHeaderCapRem`, `workHeaderCapRem`;
    `boardWidthRem` stays for a board's own width): the band is always the container's
    width, so it can never resize on a switch either. Heights: a header's tabs (`SegmentedControl` md/sm,
    `.pill-tab`), buttons (`Button size="sm"`), icon buttons (`IconButton size="sm"`) and date navigation
    are all **36px, 44px on touch** (`.seg-btn` 30px in a 3px-padded track; `.pill-tab` 36px) — checked at
    402, 874 (sideways), 1469 and 2450 on every page with a header switch. A tab bar looks like a recessed
    segmented control (a few tabs) or accent pills in a scrolling row (many), both flush left at the band's
    padding. (Before: segmented tabs were 46px, pill tabs 34px, header buttons 44px.)
  - `boardWidthRem(layouts, step)` gives a board's widest width at a step. **A page whose sections (tabs) lay out different
    boards has ONE header** — the page's width — and the same lines in every section, so the header and its tabs never move or resize on a switch (owner,
    31.10.2026: "the layout should not move while navigating between sections"; Personal and Settings).
    When the header's text changes with the section or the day (Personal's date and day line), give it
    `PageHeader steady` and a one-line subtitle (`<Truncate>`): its title column takes a fixed share of the
    row, so where the actions go depends on the width only. (A view switch that changes the page's own
    board — Work's Board / List — is not a section; it is left as it is.)
    **The bar's box, lines and tab places are the same in every section** (owner, 03.11.2026: "should not
    be reshaped, moved, resized when changing tabs"): a control only some sections have goes in a
    `SteadySlot` (`src/shared/ui/SteadySlot.tsx` — every section's version in one grid cell, the hidden
    ones `invisible` + `inert`, so the slot keeps the largest one's room everywhere: Training's Log and
    Library views, Food's day picker and Add recipe), never `{tab === 'x' && …}` in the header; one that
    would add a row only for one section sits under the bar instead (Shop's Owned on a phone). A header
    width never follows the open section's board or its card count (Projects: the most cards any status
    shows), and a switch label never changes with the open section (Projects' counts). With a mouse,
    `<main>` keeps a stable scrollbar gutter, so a section too short to scroll doesn't make the page
    wider. `scripts/verify-page-board.cjs` lists every page with a section switch in its header — a new
    one fails until it is listed — and refuses a section-only part in a header.
    `useElementWidthRem` (`src/shared/hooks/useElementWidth.ts`) measures a component's own width in rem
    via a callback ref.
  - Anything placed by PageBoard sizes its inner grids and rings on its own width (`@container` +
    `@[..rem]:`), never viewport `sm:/lg:` — a 24rem side track at 2450 is narrower than a
    phone-landscape viewport.
- **List + detail** (Developer Activity/Errors/Memory, `LIST_DETAIL_BOARD`): below 60rem rows open in
  place. From 60rem, toolbar + list keep main and the picked row's detail sits in a sticky pane beside
  them (`max-h-[calc(100dvh-7rem)] overflow-y-auto`), spanning two tracks from 100rem. The picked row is
  `bg-accent-50` + `aria-current`. The pane falls back to the first listed row (`paneSelection`) and is
  never empty while the list isn't.
  - Shop's Owned no longer has a pane (owner, 23.11.2026): a tapped thing opens the record popup at every width.
- **Collections**: `grid-cols-[repeat(auto-fill,minmax(19rem,22rem))] justify-start` (column count
  follows width, cards keep their size); in a wide track use `repeat(auto-fill,minmax(MIN,1fr))`
  (auto-fill with a fixed maximum counts by the maximum). A section's own grid counts its columns by its
  own width (`@container`: Media's library groups, Work's rail, project phases), so a wider track shows
  more items, never wider ones. A grid that gains columns by steps declares its base track
  (`grid-cols-1`). Items that vary in height (phases, library groups) never use a row grid: deal them
  into column stacks by index (`dealByIndex` in `projectBoard.ts`, `PhaseColumns`) or wrap
  content-sized blocks. Alphabetical multi-column lists use `columns-*` with `break-inside-avoid` rows.
- **Picture tiles** (Shop's Wishlist and Owned's big pictures; smaller than cards, so they have their own rule):
  **every tile on a page is one size** (owner, 24.11.2026: "Every box should have the same exact size!"). Width: two
  equal ones a row on a list under 40rem (a phone), else fixed 12rem tracks (`wishTile.TILE_GRID` =
  `grid-cols-2 @[40rem]/page:grid-cols-[repeat(auto-fill,12rem)]`, measured `tileBlocks`) — never `minmax` or `1fr`,
  which made tiles of different widths in grids of different widths — with one 0.625rem gap. Height: fixed parts
  only. A Wishlist tile is the 4:3 picture well (`bg-well`, §2.1; with no picture, the category's default picture or
  the initials, §3) with one belt (§3), a title two lines tall (`TILE_TITLE`), then `TileLines` — the price with
  where it was read (one line; a shop link cuts its address inside itself and keeps its ↗), the facts (one line),
  the price history (its own line), the notes (two lines) — each cut by `Truncate`, an empty one keeping its room,
  and one action row (`TILE_ACTIONS`: the one-tap action + ⋯). The loading copy has the same parts. The tiles wait
  for their own reads and the default pictures' chunk, so nothing appears under a drawn tile (§5). **One layout for
  every picture view** (`tileKit.PictureCategories` around `PictureBlocks`): each sub-group a block named once above
  its own tiles, the blocks laid in lines from the list's own width (`wishTile.pictureLines`): a block shares a line
  only when all its tiles fit in what is left (so a line has no hole under a shorter block), each goes on the first
  line it fits (a small block fills the end of an earlier line; two one-tile groups share a phone's row), and a block
  of a line's tiles or more has a line of its own. The sections (categories) pack the same way one level up
  (`categoryLines`): a section whose blocks fit in one row is as wide as that row and shares a line with others that
  fit, each with its own header, total and fold (the header cuts the total first); a section that needs more rows
  has the whole width. The gap between blocks and sections is the tiles' gap, so every tile sits on one column grid.
- **Compact rows** (Shop's Owned): a collection read as a list — one row per thing, the same two lines every
  time (a 40px picture square — `RowPicture`, the tiles' well at a row's size — then the name and the number on
  the first line; the facts, cut at the end, and at most one `TonePill` on the second, which is always as tall as
  the pill), so a column of them lines up; rows sit in one `card` per group, divided by `divide-line`, each
  group's label once above its card. Sub-items (accessories) follow their row as indented one-line rows, so a
  group varies in height: a wide list deals its groups into column stacks by its own width (`rowStacks`: 21rem
  and up, each at most 40rem — W2 — and never more stacks than groups), never a row grid.
- **Widgets** adapt to their own box with container queries (`@container`, `@sm:` … `@4xl:`), not the
  viewport.
- **Glance tiles on phones**: 2 columns (`grid-cols-2 gap-3`), each tile opens its detail in a popup.
- **A control inside a glance screen** (`GlanceCarousel`; the Money tile's converter): a tap on a field, a picker or a button is the control's own — never the tile's detail, never the start of a drag (a drag elsewhere on the screen still turns it); its fields are `select-text` in the `select-none` tile; screens not showing are `inert`, so Tab never lands in a hidden field. The screen fits the height the tile already has.

### 6.4 Width caps (measurable)

Single-line content ≤ 640px · text inputs ≤ `max-w-md` · auto-fill columns ≤ 384px · charts capped
by role (`max-w-2xl` small trend, `max-w-4xl` primary) and aspect-locked · no horizontal page
overflow at 402 / 1469 / 2450px, and at 1469/2450 at most one side track (24rem) left empty in the
default view (`scripts/audit-page-width.mjs`). Verify at those widths (§6.6 → W6).

### 6.5 Header art

Every page except Games has a **still, drawn picture of its subject** behind its top (owner,
12.10.2026: "a background image on the top for every page — a related image"): soft art in the
app's own colours, never a photo. One shared way, so every page behaves the same:

- **Where.** `<PageHeader art={<XHeroArt />}>` puts the header's visible content in one card band
  (`PageHeroBand`, `src/shared/ui/PageHeroArt.tsx`; thin — `py-1.5`, at least 3.25rem / 3.5rem from `sm`, close under the shell: owner, 16.10.2026, "moved a bit up and thinner") with the art behind it — at every width, phones
  included; with nothing visible the band shows the art alone. A page with no header controls puts
  `<PageHeroArt>` in its first card instead (`relative isolate` card, content `relative z-10`,
  placed with `useHeroArt`) — only Home's brief, measured against its greeting.
- **Placement** (`useHeroArt` measures, `heroArtPlace` in `heroArtRules.ts` decides —
  `scripts/verify-hero-art.cjs`). The art is as tall as its host (at most 6.5rem), anchored right,
  in the free stretch nearest the right edge (≥ 12rem wide, 12px of air from controls and text), so
  a switcher, a button or a line of text never sits on it; what reaches past the stretch's left
  fades out over 3rem. With no such stretch (a phone, a narrow header) it sits behind the controls.
- **Dimming.** Opacity 0.22 light / 0.26 dark in free space, plus a fade over its own left 40 %.
  Behind controls and text it drops to 0.04 light / 0.14 dark: the most the faintest body text
  (`fg-muted`) allows while keeping 4.5:1 with every accent preset (`verify-hero-art` works it out
  from the tokens; also measured on real pixels at 393 and 1469px in both themes).
  No animation, no timers, no network; `aria-hidden`, `pointer-events-none`.
- **Colours.** Only `HERO.accent` / `HERO.muted` (fills) and `HERO.hole` (the card surface, for cut-
  outs), plus their `…Line` strokes — tokens, so both themes and every accent work. This art (and
  the glance tiles' corner art below) is the one place the accent is decoration.
- **Home's glance tiles** carry a small corner version (owner, 13.10.2026): `GlanceCarousel`'s
  `art` takes a motif from `src/features/home/components/glanceMotifs.tsx` (192 × 88 canvas, the
  subject in its right half) and `GlanceArt` draws it in the tile's top-right corner, in the band
  above its first line (2.75rem tall, at most 6rem and a third of the tile wide) — right of the
  label, behind the chevron — so it is never under text, adds no height and always takes the
  free-space opacity (`scripts/verify-glance-art.cjs`).
- **A new page's art:** one `src/features/<feature>/components/<Feature>HeroArt.tsx` returning SVG
  content drawn on the 640 × 140 canvas (`HERO_ART_VIEWBOX`): a few dozen simple shapes, the subject
  in the right half (the left 40 % fades), something quieter on the left; pass it as `art`. A
  sideways-scrolling tab strip in the band bleeds to its edges with `HERO_BAND_BLEED`. Add the page
  to `scripts/verify-hero-art.cjs`.

### 6.6 Layout width rules (W1–W7)

Cards keep their own width caps; a page uses a wide screen by ADDING columns, never by stretching
cards. Pages use `PageBoard` (`src/shared/ui/PageBoard.tsx`, rules in `pageBoardRules.ts`).

- Page wrapper: `PageContainer` (`px-4 sm:px-6 lg:px-8`, left-aligned, `@container/page`). Default cap `max-w-[135rem]` = the widest board; beyond it the page stays left-aligned. `narrow` for forms, `full` only for a page with its own full-width layout. Page background `bg-canvas`, cards `.card`.
- **W1 · Container-relative, not viewport.** Anything placed by PageBoard sizes its inner grids and rings on its own width (`@container` + `@[..rem]:`) or the page's (`@[61rem]/page:`), never viewport `sm:/lg:` — a 24rem side track at 2450 is narrower than a phone-landscape viewport.
- **W2 · Column flow.** Collections flow into content-width columns: `grid-cols-[repeat(auto-fill,minmax(MIN,MAX))]` + `justify-start`; caps: picture tiles `10rem` and up (`1fr`, §6.3 — under 2 × 10rem a tile, never a card's width), dense rows `15–18rem`, cards `19–22rem`, large cards `24–28rem`; a single content row never exceeds **40rem**. In a wide track use `minmax(MIN,1fr)` (a fixed maximum makes auto-fill count columns by the maximum and leaves a column's worth empty). A grid that gains columns by steps declares its base track (`grid-cols-1`) — an implicit `auto` track grows to a long title's min-content and a card's `overflow-hidden` hides it from the audit. Items of varying height (phases, library groups) never use a row grid: deal them into column stacks by index (`dealByIndex` in `projectBoard.ts`, `PhaseColumns`) or wrap content-sized blocks. Alphabetical multi-column lists use CSS `columns-*` with `break-inside-avoid` rows so the order reads down each column. (Exception: `TodaySummary` uses explicit column steps — positional stability outranks column flow there.)
- **W3 · Controls are content-sized.** Text/search inputs `≤ max-w-md`; info banners `w-fit`; a one-line control is never full-width.
- **W4 · Charts: aspect-locked + capped** by role (small trend `max-w-2xl`, primary `max-w-4xl` = 896px).
- **W5 · Detail on demand.** Secondary info lives in a hover/tap peek (desktop hover + mobile tap): `HoverPeek` (§5).
- **W6 · Measurable.** At 402 / 1469 / 2450: no horizontal overflow; no single-line content > 640px, no auto-fill column > 384px, no text input > 512px, no chart svg > 896px; and at 1469 and 2450 the default view leaves at most one side track (24rem) empty. A page with fewer sections than columns documents where it stops. Check with `node scripts/audit-page-width.mjs --harness <dir>` (`--glance` checks Daily's glance cells full vs empty day).
- **W7 · PageBoard.** One main track (≤ 56rem, a layout may lower it) + 0–3 fixed 24rem side tracks, 1rem gaps. The step is measured on the page's OWN width, never the viewport: < 60rem one stack (phones, tablets) · 60–100rem main + 1 side (1280/1469 laptops) · 100–128rem main + 2 (1920) · ≥ 128rem main + 3 (2450). A layout that lowers main may mark a step `early`: it starts as soon as its tracks fit (§6.3). Each step declares which section goes in which column (`{ top, columns: [[…], { stack, span, sticky }], bottom, main, lead }`) or row (`rows: [[[…], { stack, span }], …]` instead of `columns`); columns are stacks (no masonry, no dense packing), so positions never depend on content. A section that moves column at a step change remounts (desktop resize only). Rules:
  - `lead: n` puts side tracks before main: a rail that drives or sums up the main column (a calendar, a day's totals, an add form) reads first on the left.
  - A section that can be empty goes in the last track, so an empty track is only ever at the far right. A card whose content is bounded (≤ 2 metrics, a few short rows) never spans; the window stops early with empty trailing tracks, documented in its board file (Cardio, Coach, Goal at 2450).
  - A band (`top`/`bottom`) spans only the tracks its own step declares, so a full-width band is declared at every step. Never put a collection in a `bottom` band under a much taller column (it starts after the tallest column ends); give it a column.
  - A section that is its host card's block on a phone is **absent** from step 1; the host decides with `keysAt(layout, useBoardStep())` (Health Sleep breathing, Cardio recovery, the Goal blocks).
  - A `sticky` column pins only while it fits the scroll area (`StickyStack` re-checks on resize). A page header is the page's width, never capped to its board (23.11.2026, §6.3); `useElementWidthRem` (`src/shared/hooks/useElementWidth.ts`) measures a component's own width in rem.
  - **Cards that must line up across tracks go in `rows`.** Independent column stacks line up only when their heights happen to match. A row is one grid row on the board's tracks (its cells' spans cover every track): each cell stretches to the row's tallest and grows its last section, content top-aligned, so the row's cards share one top and one bottom whatever their content — the grid does it, nothing is measured. A section that holds its own grid (Home's `pair`, the week | the tasks) passes the height on with `h-full`. A step has `columns` or `rows`, never both; a row cell is never `sticky`. A band that must line up with the tracks lays its own grid on `boardTemplate(tracks, main)` (Home's split laptop board: brief | transit, then week | tasks | weather as rows; the glance row under them on the same tracks).
  - Layouts live in `homeBoard.ts`, `dailyBoards.ts`, `foodBoards.ts`, `wishesBoard.ts`, `datesBoard.ts`, `healthBoards.ts`, `trainingBoards.ts`, `mediaBoard.ts`, `workBoard.ts`, `projectBoard.ts`, `developerBoards.ts`, checked by `scripts/verify-page-board.cjs` (Home, Daily), `verify-life-boards.cjs` (Food, Wishes, Health, Training) and `verify-feature-boards.cjs` (Media, Work, Projects, Developer).
- **No density setting.** A Comfortable/Compact/Dense toggle was tried and rejected — don't reintroduce it.

Reference screens: phone 402×874 (iPhone 16/17 Pro) and the same phone sideways (874×402), laptop
1469×680, monitor 2450×1130. Read a browser's size with `window.innerWidth + 'x' + window.innerHeight`.

---

## 7. Motion

| Movement | Duration / curve |
|---|---|
| Hover, press, colour changes | 100–150ms ease |
| Press feedback | `scale(0.98)` buttons, `scale(0.99)` cards, `.press-feedback` `scale(0.96)` + 85% opacity on other tappables |
| Popup / sheet enter | 300ms `cubic-bezier(0.2,0.8,0.2,1)` (phone slides up), 200ms fade+scale (dialog) |
| Popup leave | 200ms (dialog, drawer); the phone sheet slides out on its 300ms curve |
| A popup opened from a card or cover | grows out of it on the enter's own time and curve (300ms phone sheet, 200ms dialog) and shrinks back into it in 240 / 180ms (View Transitions, `popupGrow.ts`); anywhere else the enter above |
| Route change | 180–220ms slide/crossfade (View Transitions), else the `.page-in` rise (300ms) |
| Phone content entrance | `.stagger-in` (≤ 639px): children cascade in 35ms steps from 25ms, capped at the 8th |
| A tick (`Tick`) | the mark pops from its middle (380ms), the check draws (280ms), a line crosses the words (340ms); the row waits 700ms in its place, then leaves |
| A row leaving / arriving (`RowList`, `useListMotion`) | fades and slides 24px while the gap closes / the gap opens and it fades in: 320ms `cubic-bezier(0.2,0.8,0.2,1)` |
| Active tab icon | `animate-tabPop` (300ms overshoot) |
| A small chart's bars | `motion-safe:animate-barGrow` / `barGrowX` (500ms from the baseline, once, 30–40ms apart; the weekly report) |
| A chart (recharts) | draws itself in once, 450ms `cubic-bezier(0.2,0.8,0.2,1)`, when it first comes on screen (`useChartDrawIn`); static after |
| Rows of a long list scrolling onto the screen | `.scroll-rise`: fade + 12px rise over the first 56px above the bottom edge, driven by the scroll (`animation-timeline: view()`) |
| Drag-to-close release | 220ms settle |
| A late line or box in the Diary's list that had no room kept (or kept room nothing filled) | the parts under it glide to their place and a part that grew is uncovered as they leave it — and what sits under the list (on a phone, the Your day card) glides with them: 200ms `cubic-bezier(0.2,0.8,0.2,1)`, transform and clip only (`diary/hooks/useLateGlide`); with the room kept right nothing moves |

Count-ups (`AnimatedNumber`) keep the number on screen while a new value loads (`ready={false}`) and
always count from it. While counting, the box keeps the width of the wider end (`align="end"` next to
text, `center` in a ring), so neighbouring text doesn't move. `ProgressRing` sweeps from empty once,
then keeps the last real share while loading.

**The motion set is always on** (the Animations setting was removed 2026-09-29): card hover lift of 2px (mouse only);
`AnimatedNumber` count-up (500ms ease-out); `ProgressRing` sweep (600ms); task check pop + strike
fade-in; rows leave and arrive (`RowList`); toasts fade out (150ms); the Truncate bubble fades in. CSS lives outside `@layer`;
JavaScript motion checks `useMotion()` (false only under reduced motion).
**`prefers-reduced-motion` always wins**: a global rule takes every animation and transition to ~0 (the
loading spinner excepted), including popup slides, `tabPop` and the toast entrance. No decorative
looping animation. View-transition and runtime-only selectors live **outside** `@layer` in `index.css`
(Tailwind purges them otherwise); the growing popup's own are in `shared/modals/popupGrow.css`, plain CSS
that loads with its engine.

### Everyday taps (25.12.2026)

The owner, 25.12.2026, on the review page's proposals: "I almost see no animation on the website.. So it's important that
they are visible at least a bit" · "Haptic feedback worked here on Claude app yes" · "Go for 1". Round 1 is three
things, one shared piece each; what follows is the lead's design, not the owner's words.

**1. Answer the tap at once.** What a tap asked for shows on the tap, never after the server's answer.
- The value is a cached row or list: the hook's `useMutationWithFeedback({ instant: { root, patch } })`. `patch` writes the
  result into the cached answers; a write that fails takes only its own tap back (`takeBack.ts`: whatever else changed
  meanwhile stays) and its toast says why. Taps in a row all count: nothing is read again while another write that shows
  under the same root is on its way, and two taps on one thing are sent in order, so the last is what is stored
  (`shared/query/instantWrites.ts`). The device copy waits for them (`persist.ts`), so a tap never sent is not kept as done.
- The value is worked out from several reads (a repeat's day, a dose, a session): `useAsked(real)` in the row.
- Not stored yet is a shade lighter where a mark or a bar shows it (`Tick saving`, `.is-saving`); a control is never greyed
  out or disabled because its own last tap is on its way, unless a second tap would do harm.
- A failed save never looks saved, and a write that asks first (a confirm, a Where question) shows nothing before the answer.

**2. A tick you can see.** `Tick` is the one tick for something the owner does and marks done (`Struck` for its words;
`shape="box"` for a thing to buy). `holdTick(id)` on the tap, `releaseTick(id)` when it is taken back; the row passes
`useTickedNow(id)` as `justDone`, and a list that puts done rows elsewhere keeps held ones where they were
(`useTickHold`; tasks: `taskRules.inOldPlace`). Only the row's place waits: the write and every count go at once.

**3. Rows leave, lists settle.** `RowList` (or `ref={useListMotion()}`) on the element whose direct children are the keyed
rows. A row taken out fades while its gap closes; one added, or back by Undo, opens its gap. A group that empties leaves
the same way when the list around the groups is one too. `scope` names what the list shows (a day, a tab, a filter), so a
switch never plays; nor does a first load, a row swapped for itself, or more than 12 rows at once. The code
(`listMotionEngine.ts`) loads once the page has drawn, is no part of the first download, and does nothing under Reduce
Motion (the tick is still held, so it is still seen).

**The small tap in the hand.** Safari gives it for its own `<input type="checkbox" switch>` and nothing else (no Vibration
API on the iPhone), so `HapticInput` lies see-through over `Tick` and `Switch`: the finger is on the real switch. The owner
tried eight ways of building it on an iPhone (25.12.2026: "All of them works"). Never click it from code: that gives nothing.

### Shared controls (25.12.2026)

The owner, 25.12.2026, on round 2 of the motion review: "Go for 2". What follows is the lead's design, not the owner's
words. One engine moves the shared controls everywhere (`controlMotionEngine.ts`, rules in `controlMotionRules.ts`). It is
loaded once the page has drawn and goes by what a control already says about itself, so **no screen calls it**. Until it is
there, offline and under Reduce Motion, everything changes at once, as before (`verify-shared-controls`).

- **The glass switch** (`SegmentedControl`, `.seg`). The owner, 25.12.2026, with a picture of the old one: "They are old
  fashioned. Apple has a good glass view and when you change it slides" · "Do that on every single one that use that on the
  pic". A see-through track with a pill of glass on the chosen one. A tap lifts the pill, it stretches on its way and lands; a
  finger on it lifts it, and it can be dragged to another place (sideways only: up and down still scrolls the page). The look
  is `.seg` and its `--seg-*` colours in `index.css`; every such switch uses it, and none draws a track of its own. One sets the
  pill's two colours to the accent: Media's All | Shows | Movies, after the owner's picture (26.12.2026).
- **Tabs slide.** The highlight of a `.seg-btn`, a `.pill-tab` in a `TabTrack` or the phone's tab bar is its `::before`, behind the words of the whole row, and it
  travels to the tab that was tapped (0.3 s). A tab row with a look of its own (the week strip, the meal plan's days) takes
  the class `slide-tab` and gives the chosen one no fill. It plays when exactly one tab goes off and one on
  (`aria-selected`, `aria-pressed`, `aria-checked`), so filters that switch by themselves never slide. Under the tabs in a
  page's header the new section fades in.
- **The tap first, the view after it.** A tab row that switches a page's view takes `view` (`<SegmentedControl view>`), a
  page's own pills are `<PageTabs>` (`shared/components`), and a row with a look of its own uses `useViewTap`: the tab lights and slides at once, and the view is drawn behind it in slices — drawing a
  full day takes a phone up to half a second, and until then the tap showed nothing. The section fades in when it is there
  (`data-coming` on the row meanwhile). Never on a value in a form. In the bottom bar and the side menu the tapped page
  lights up before the page change starts (`useShownPath`). A tab whose code comes on its own has its own `<Suspense key>`,
  so its loading copy shows and not the tab before it. A choice kept in a store (Games' Stats) can't be drawn in slices from
  there: its view reads it through `useDeferredValue`.
- **Buttons hold still.** `Button loading` keeps the button's size: the words go see-through and a spinner stands in the
  middle, only after 150 ms, so a quick save shows none. Never change the words too ("Saving…").
- **Sections open.** A heading with `aria-expanded` (no menu, no search field) or a `<details>`: what the tap adds unfolds,
  what it takes away folds up (0.28 s).
- **Menus unfold from their button** (0.2 s) and are gone in 0.11 s: every Headless UI panel with an `anchor`. Give a menu no
  `transition` and no `data-[closed]:` classes of its own.
- **Numbers roll.** `<Rolling of={date}>{text}</Rolling>` for a number a tap changes while it is on screen: only the digits
  that changed roll over. `of` is what it is the number of, so another day's number just stands there (`null` while the
  read has not answered: the 0 shown until then never rolls). A headline number
  that counts up stays `AnimatedNumber`. A bar takes the class `bar-fill` and eases to its new length.

### Finishing touches (25.12.2026)

The owner, 25.12.2026: "Go for 3" · "Go deeper." Round 3 of the motion review; what follows is the lead's design.

- **Confirm at the finger.** `<CopyButton text label>` (in a page's first download: `CopyLater`): its icon becomes a ✓, no
  message; `next` adds one only when there is something to do with it ("paste it on FINN"). A heart, star or bookmark has
  `data-pop` and `aria-pressed`: its icon swells as it fills, and its hook is `silent`. A message stays where Undo lives in it.
- **Back online.** `OfflineBanner`, its words in `shared/outbox/rules.lineOf`: offline it says how many changes are kept on the device
  ("Keep the app open" only for one that is not), and so does a line that is dead though the browser calls it online; back, the same
  pill turns green, says "saving 2 changes", then "2 changes saved", and leaves. It stands under the page's bar and lets taps
  through (`pointer-events-none`): the search is most wanted offline.
- **An edit window sends only what was changed in it** (29.12.2026, `shared/utils/changedOnly`, against the row as it was when the
  window opened): the window may stand on this device's kept copy, and a field nobody touched must not put that copy over what another
  device wrote since. Project, phase, wish and Shop's errand do; a new edit window does too.
- **A sheet of one-tap answers** ("When did you watch it?") calls `dropStrayTap` (`shared/ui/strayTap`) as it comes up and as it answers:
  half of a double tap, on what opened it or on what lies under it, is no answer.
- **A box that saves itself** keeps its words when the save fails as its popup closes (`shared/utils/unsavedText`, in memory, emptied by
  signing out): opened again, they are there, and the next close sends them. Media's and Games' notes do.
- **A popup without a connection.** One that can't load its row says "No connection. It opens as soon as there is one."
  (`EntityModalPending`, `WAITS_FOR_CONNECTION`), never a loading copy that stays; and a save that waits for the connection doesn't
  hold it: `ModalShell`'s `dismissible` is off only for a save under way.
- **A daily tap is never lost** (26.12.2026, `docs/platform-shell.md`): a new one that can be sent twice and count once is a `KeptWrite`
  with `useKeptWrite` (`shared/outbox`), listed in `src/app/keptWrites.ts`. Its `mutateAsync` may answer `WAITING`: there is no answer of
  the database then, so nothing that needs one (an Undo by id) is offered.
- **Steps have a direction.** `data-step-view={date}` on what a day, week, month or page stepper changes: the new content
  comes in from the side it lies on, 14px. With something else that can change before a colon (`week:2026-12-21`), only a
  step within the same one moves.
- **A quiet finish.** `<DoneMark done of={date}>`: one ✓ that draws itself when the day's last task, the water or protein
  goal, every dose or a season gets finished on screen, never again on return. Never for going over calories.
- **What came in by itself.** `<Arrived id value>`: a weigh-in, workout or lower price that is new since it was last on
  screen on this device gets a soft tint that fades. The device keeps a short mark of it, not the value as it is, until sign-out
  (`arrivedMemory.ts`).
- **Counters catch it.** A counter whose row leaves is a `Rolling` one. **Late saves** (over 0.9 s) of a heart, star or
  bookmark are a shade lighter (`useUnsaved` + `.is-unsaved`). Pull to refresh says since when the page is this fresh. The
  barcode frame turns green while the code is already looked up. Ask AI's card keeps its size while it saves.

### Four effects, one mechanism each (22.12.2026)

The owner, 22.12.2026: "You are also allowed to use some New graphical things such as animation or what was
it called idk :D" — and: "But remember first goal is to load app and data faster!" The lead offered this
option and the owner picked it (the lead's words): "New animations — A card or poster grows into its popup
(View Transitions), charts draw themselves in, numbers count up, lists slide in as you scroll. All respect
Reduce Motion." So: no animation delays content, no new library, and each effect has one shared mechanism
(`verify-motion-effects`).

**1. A popup grows out of the card that opened it** — `src/shared/modals/popupGrow.ts` (the thin part
every page downloads) → `popupGrowEngine.ts` + `popupGrow.css` (the work, loaded once the page has drawn;
rules: `popupGrowRules.ts`).

- A card or cover says it is an origin with the attribute `data-popup-origin=""`. Mark the picture when a
  card holds several actions, the card when its one press opens the popup. An `interactive` `Card` is one
  by itself. Today: every media cover that opens the title popup (`PosterTile`'s grids, and the rows and strips with a
  cover of their own: Continue watching, the Queue, Coming soon, Bookmarked, Following, Airing this week,
  Tonight's pick, the Year-in-review rows, Home's recent titles, Daily's Watching card), the book cover
  (`BookCover`, so every list of books), Shop's picture (`PictureWell`), the Food library card, a game's cover
  (the Library's `GameTile` and list, the Queue).
- No screen does anything else: the modal store notes the origin of the press that opened a request (the
  origin the click was on, or the one inside the pressed button), `ModalShell` lets the browser morph the
  origin into its panel with one view transition (the shared name `popup-grow`, given only while it runs),
  and the store's `close` morphs the panel back.
- Never two animations: a popup that grows has Headless UI's own enter transition off. Only a popup the
  host renders grows (an entity popup: it unmounts on close, so it has no leave transition to lose); a
  controlled `ModalShell` is untouched.
- Many popups show a loading shell first and then the real one — `EntityModalPending` in 19 adapter
  files, a loading shell of their own in a few (the supplement doses). The first shell
  grows; the `ModalShell` that takes its place is simply there, open, where the first one stood: the
  engine holds its panel and backdrop (`data-popup-settled`) until Headless UI has finished their enter.
  A sheet opened from inside the popup keeps its own enter (the popup's panel is still on the page).
- It falls back to the enter above: without View Transitions (Safari before 18), under Reduce Motion, for a
  confirm, when the popup's code took more than 1.5 s to load, when the origin is off screen. Closing by
  dragging the sheet down never shrinks back (the sheet is on its way down); neither does a Back the
  browser animated itself (the iPhone's edge swipe: `hasUAVisualTransition`). Back, Esc, the backdrop and
  × close as before, and shrink back where they can.
- The cost: the popup shows one or two frames later than before (the browser takes its "before" picture
  first); nothing waits for the animation. The first download carries only the thin part (about 1 kB of
  gzip on every page): `ModalHost` loads the engine and its CSS at the first quiet moment after the open
  page has its data (`useIdlePreload`), so a popup opened in the first second or two of a visit still
  opens the old way.

**2. A chart draws itself in once** — `useChartDrawIn` (`src/shared/components/charts/`, rules:
`chartDrawRules.ts`). Every recharts series takes its animation from it and never sets
`isAnimationActive` or a duration of its own:

```tsx
const { key: drawKey, attach: drawRef, series: draw } = useChartDrawIn()
<div key={drawKey} ref={drawRef} style={{ height: 140 }}>
  <ResponsiveContainer>…<Bar {...draw} /><Line {...draw} />
```

- A chart on screen when it mounts draws at once; one below the fold is there, static, and draws when
  the scroll brings it in. After that one draw it is static: a data refresh, a tooltip or a re-render
  never animates (before, recharts' default re-drew a line over 1.5 s on every new answer). Under Reduce
  Motion it never draws.
- The one draw is never spent on an empty chart. A chart that can mount before its values says so with
  `{ ready }`: `HealthTrendChart` and `BarLineChart` work it out themselves (a first number in their
  data — the Health sections mount the chart on an empty axis while their read is out). Every other
  chart file mounts its chart only once it has data (a skeleton or a line of text before);
  `verify-motion-effects` holds each file to its answer.
- `{ morph: true }` keeps a chart easing to its new shape after the draw — only the Games analytics
  columns, which did that already when the range changes.
- recharts' own `'ease-out'` is an ease-in-out, so the curve is spelled out.

**3. A headline number counts up** — `AnimatedNumber`, as before. A `StatTile` with a whole-number
`value` now counts by itself (Books' Today / Streak / Finished / Pages, Media's Movies / Rewatched,
Strava's Activities, Shop's "You own"); also Media's Episodes, the Improved / Flat / Declined counts
and a muscle's sets per week. Not a temperature, a rate, a time or money text: a count-up is for a count.

- A count starts at 0 and reaches its value in 500ms the first time it shows; after that it eases from
  the number on screen. So it is only ever given a real value — never a 0 or a guess that stands in while
  a read is out: the count would run to the wrong number first.
- A tile whose number depends on a read that may still be out passes `ready` to `StatTile`. Until its
  first real value the tile keeps only the number's room; later it holds the last number
  (`AnimatedNumber`'s own `ready`). Books' Streak (the Kobo's last sync, the saved goal) and Finished
  (the library) do; every other tile is drawn only once its data is read. `verify-motion-effects` lists
  the `StatTile` callers — a new one is looked at and added there.
- A number that ticks while the screen is open (a running timer) stays plain text. None of today's
  tiles does: Books' Today changes only when the reading events are read again.

**4. Rows rise in as they scroll onto the screen** — the class `.scroll-rise` on a long list or grid
(`index.css`): each child fades in and rises 12px while it crosses the bottom edge. Today: every poster
grid, Shop's picture tiles, the Books grids, the notification center's rows. Not the Games and Media libraries: they keep
only the rows around the screen in the page, so the class's "first 48 children" would be every row, all the
time (at a quarter of the processor's speed it cost a fifth of the frames).

- The scroll drives it (`animation-timeline: view()`), so it runs on no timer and nothing on screen at
  first paint moves; only transform and opacity. Inside `@supports`: a browser without scroll-driven
  animations (Safari before 26) shows the list as before. Under Reduce Motion the rule does not exist.
- On the phone the range starts at the tab bar's top edge (the page scrolls on under the bar). The curve
  puts most of the fade in the first pixels, so a row resting at the edge is not left half-faded.
- Only a list's first 48 children: every waiting row is a layer of its own (measured on 300 covers in
  Chromium: 312 layers and clearly more main-thread work while scrolling without the cap, no difference
  with it). Deeper rows scroll in as before.
- An ancestor with `overflow: hidden / auto` between the list and the page's scroller switches it off
  silently (the rows then count as always in view): use `overflow: clip` there, or leave the class off.
  Never on the same element as `.stagger-in`.

---

## 8. Popups (sheets and dialogs)

**`ModalShell`** (`src/shared/modals/ModalShell.tsx`) is the only popup chrome:

- Phone: bottom sheet, 34px top radius, grab handle, **drag down to close**, max 92dvh, footer
  safe-area padded. `mobile="fullscreen"` for flows that need the whole screen (camera, cook mode,
  large pickers).
- `sm:` and up: centered dialog, 26px radius, sizes `xs` (confirm, 24rem) · `sm` 28rem · `md` 32rem
  (default) · `lg` 42rem · `xl` 56rem.
- Backdrop `bg-scrim/45` with a 2px blur (`/70` in dark).
- Header: title (`text-title`) + optional subtitle + `headerActions` + a 44px close button (on phones
  the header is a drag handle too); or a `hero` (image/art) with the close button floating over it
  (`heroToEdge`: the art reaches the sheet's top edge, the handle and the × lie on it in white, and the whole
  hero drags — a game);
  no title → pass `ariaLabel`. Body padding defaults to `p-4 sm:p-5` (`bodyClassName` overrides).
  Sticky footer for actions: `FormFooter` (§5, One look per job). A lone button that closes a sheet ("Show 12") is `block`.
- `compact` — a lighter chrome for a form sheet (the item screen): a `text-lead` title with no hairline
  under it, a 36px close button, tighter body and footer padding (the footer keeps its hairline). Its
  actions are `size="sm"` and content-sized on every width: the one primary on the right, Cancel as a
  ghost beside it, Delete (an icon on a phone) on the left.
- **Back closes only the top popup** (`useHistoryDismiss` is built in — also in `DatePopover`, every ⋯ (`MoreButton`) and
  the bell's list, so none of them takes the sheet or the page under it along). Esc and backdrop close too;
  `dismissible={false}` while a save is in flight. A page that mirrors its state into the address
  writes it through `whenHistorySettled(fn)` (returns a cancel function); never replace the address
  while an overlay is open or closing. A link inside a popup can simply navigate: the route change
  closes the popup, and Back / Forward pass over the history entries it leaves behind (one Back
  returns to the page the popup was on). `replace: true` from a single-entry overlay (the ⌘K
  palette, the More sheet) stays the tidiest — it leaves no entry behind at all.
- Stacking is automatic: a popup opened from a popup sits above it; confirms use `layer="confirm"`.

Two ways to use it:

| | When | How |
|---|---|---|
| **Entity popup** | Viewing/editing a *thing with an id* (task, block, food entry, recipe, media title, workout, wish, memory…) that can be opened from more than one place | `useEntityModal().open({ kind, id })` (§9) |
| **Local sheet** | A UI sub-step owned by one screen: filters, a picker, a scanner, a portion chooser | `<ModalShell open={…} onClose={…}>` or the `Sheet` alias |
| **Ask first** | A few choices before a one-tap action (a Quick guess preset's options) | a bottom sheet on a phone (`ModalShell`, `useBreakpoint() === 'phone'`), a Headless UI `Popover` under the tapped chip elsewhere; one body for both (`recipes/components/QuickGuessAsk.tsx`) |

Never hand-roll a `Dialog` + backdrop + panel. Never use `window.confirm` / `alert` — use
`await modal.confirm({ title })` (it renders `ConfirmDialog`, which also exists as a controlled
component; prefer the promise form). **Every delete** goes through one flow (13.10.2026): it asks,
deletes, says what happened and offers Undo — `useRowsDelete({ table, … }).run(ids, { title, done })`
for rows in the app's database (Undo puts back the same rows and what went with them, migration
144), `confirmDelete({ title, remove, restore?, done })` for anything else (no `restore` = the
question says "This can't be undone."). Never a bare delete button that removes without asking;
the one exception is a switch turned off with nothing written in it (unticking "watched at a
cinema"): `ask: false`, and the Undo toast still comes.

Side drawers (assistant, requests backlog) use `SideDrawer` (right edge, full height, 28rem by
default via `widthClassName`, `headerExtra` for a filter row, Back/Esc aware) and become a
draggable bottom sheet on phones (`phoneHeight` 88dvh, `phoneStyle` to lift it above the keyboard).
It sits on `z-drawer`, below the modal layer, so a popup opened from a drawer stacks above it.

**Records** (Shop's item record, `features/shop/components/record/`) are an `xl` popup, full screen on
phones, for an object with a life and many optional facts: a state pill + ONE row of actions, a strip of
four numbers that answers the object's question for its state, then two columns by the popup's own width
(`@[46rem]`). Facts read as text and turn into their editor on tap (`Fact`, one at a time); empty facts wait
as "+" chips (`FactChips`) instead of empty inputs; edits gather in a draft and the footer shows
Discard / Save only when something changed (closing with changes asks first). **Creating a record is the
same popup in create mode** (owner, 23.11.2026: "popup screens should be consistent" — Add something I own
was a small sheet unlike the record it makes): the same header, `RecordSection`s and `Facts` with every
editor open (`FactField`, the same label column), a draft that writes nothing until Save, and the
record's own pickers (a category with + New category…). One popup per object: never a second, smaller form
for the same fields. A read receipt's lines are several drafts in one popup, "1 of 3 ‹ ›" with Skip and
Save and next. A row that is not a record (the quick list's errand) keeps its small sheet.

**The item screen** (one item, `shared/components/plan-modal/`; owner, 10.11.2026 — step 1 of
`docs/features/item-screen-plan.md`) is the pattern for a create/edit screen of something that also lives
in a calendar. It is drawn as iOS Calendar draws its event screen and renders `ModalShell compact`
(its groups are solid panes, `.group-pane`). Top down:

- **The heading** says what it is — "New Item" / "Edit Item" — with **Add** (the one primary) beside it for
  a new one. An edit has no Save: it saves by itself, and the heading's second line (one line, always
  there, so nothing moves) says "Changes save by themselves", "Saving…", "Saved" or why not ("Not saved: …",
  warn; a failure danger with "Try again"). A mode of the whole form (This day | All days) is a
  `SegmentedControl size="xs"` beside the heading; its own question (delete one day or the whole repeat) is
  a compact confirm with its three actions in one footer row (`sm`: they don't fit the 24rem `xs`).
- **Grouped rows** (`ItemRows.tsx`): a `section-label` header over a `rounded-row` surface group; rows of
  one height (44px, `text-lead`), the label left and the value right, inset hairlines between rows (the
  first row has none). `Row` holds a control (pills, a switch, a segmented choice — `wide` lets the value
  take the room, the labels); `TapRow` is a whole-row button with the value muted and a chevron that turns
  down while its editor is open; `ToggleRow` a label and a `Switch size="sm"`; `NoteRow` a line of
  explanation or a warn / danger line. Editors open **inside the group** under their row (`Panel`, which
  scrolls itself into view), one at a time; a date or a time is a `DatePill`, which opens the one date picker.
  A row whose value is one of a list is a `SelectRow` (⇕ after the value): the whole row opens **the shared
  field list** under it (`FieldSelect`, below) — Category, Travel Time, Alert, Second Alert, Calendar, List,
  Time Zone, Repeat (the days, Custom and the next dates under it only for Weekly, Monthly and Custom), End
  Repeat (an end's value in the same row, after the list's button: the last day's pill, or − count + times;
  under it the next dates and the last, or the problem); a choice inside an editor is a `SelectChip` (Custom's
  unit, a cost's currency); the Parent search's matches are a `FieldOptions`. Owner, 28.11.2026: "İ loved the dropdown from "Show"/"Movie" selecting... I almodt want
  everything to use that type dropdown.."
- **Fields have no box**: the title (`.input-bare`, `text-title` semibold, a normal-weight placeholder,
  growing with a long title), the URL, the notes, the location's search and the labels' field are the row
  itself. A field's problem is a danger `NoteRow` under it once the field is left (not while typing).
  Every typed field takes `typingHints` (`plan-modal/fieldStyles.ts`): `autocomplete="off"`, a `name` that is no
  contact's, the keyboard's capitals and Return key for the field, no autocorrect or spell check on short values (on
  for prose: the title, notes, ✨'s sentence) and `type="search"` for a search. The owner saw "AutoFill Contact" over
  With and Search (27.11.2026); iOS guesses contact fields from a field's attributes and nearby words, so no field's
  words say "name" either — untested on a device. A placeholder is one or two short words and fits its field at
  16px (a field beside chips is sized in `em`).
- **A link in a row** (the URL): a small ↗ button after the field opens a `Panel` with the address first —
  "Opens **host**" and the whole link (`Truncate lines={3}`, its "More" shows a long one) — then **Open**
  (`btn-secondary btn-sm`, a new tab). Never a bare link that opens on the first tap.
  Text that fills other rows as it is typed says so on a **Read as** line with an undo ("Keep text").
- **Pills** (`Pill`): a date (at least 9.6em) or a time (at least 4.5em), so nothing jumps as the value
  changes — and wider only when the text needs it, never cut (the owner's screenshot, 27.11.2026: "Wed
  25.11.2026" ran into the time pill — an 8.5rem pill around 15px text, as the harness shows at Display scale
  80 %); sized in em throughout (height, padding, width), so it follows its own text, not the Display scale; `bg-surface-2`, open = `bg-accent-50 text-accent-600`, a value that can't
  be stored struck through on `bg-danger-soft`. **The time wheel** (`TimeWheel.tsx`): two scroll-snap
  columns (hours, five-minute steps) under a `surface-2` band centred in CSS, faded at the ends,
  `role="spinbutton"` per column; a finger flicks it, a mouse wheel turns it, a mouse drags it, ↑ / ↓ step
  it. Its rows are measured, never a pixel constant (`wheelGeometry.ts`: a 32px constant against 2rem rows
  put another hour in the band at any Display scale but 100 % — the owner's screenshot of 18 : 20 for 14:15,
  27.11.2026, is what the harness shows at 80 %); the offset is set with
  snapping off and set again after layout until it first settles or the owner touches it (a key, a tap or the
  timeline then glides it, under Reduce Motion it jumps), and the bold row is the one in the band.
- **The timeline** (`DayTimeline.tsx`): the whole day, one pixel a minute, in a horizontal scroller with no
  scrollbar, all in px (one pixel a minute); 20px of room before 00:00 and after 24:00; hour labels
  `text-micro text-fg-faint` centred over their `bg-line` ticks (which start under the labels' 16px row), a
  label the scroller's edge would cut hidden with its tick until it is whole ("9:00" and "15:0" were cut at the
  edges in the owner's screenshot, 27.11.2026); the day's other things as
  `bg-surface-2` blocks with a `line-strong` left edge (a `warn` ring where this item overlaps them); this
  item as an accent bar (`bg-accent-500 text-on-accent shadow-float`, `touch-none`) with grips at its ends
  (outside the bar when it is narrow); the now-line `bg-danger`, over the day's other things and under the item's own bar (its times stay readable); under it a **day strip** (`surface-2`
  track, the day's things as ticks, the visible part as an accent-outlined thumb) that works as its
  scrollbar, and one caption line. Respect Reduce Motion: scrolls jump instead of gliding. An all-day item
  gets **the day band** (`AllDayBand`) instead: one `accent-50` track with the day's things as ticks and the
  caption line — no hours to drag, so no room taken for them.
- **Marks** (`FieldMark.tsx`): where each field goes — Apple's logo
  (a CSS mask in `bg-fg`, so it follows the theme), Google's (its own colours: an identity colour), the
  app's logo. A titled card's marks are **one banner** (owner, 24.11.2026: "Use them as banner instead. And like a
  bit shadow"; the owner chose the "Peeking logo"): each place once, 44px, tucked behind the card's top-right in the
  free space beside its title (the card hides its lower part), faded (`--mark-banner-opacity`, 0.5 light / 0.6
  dark, more on hover) with a soft `drop-shadow` (`--mark-banner-shadow`: a dark shadow in light, a light halo
  `rgba(203, 213, 225, 0.4)` in dark — a black one was lost on the dark sheet) — `.mark-banner`, never under a
  row, no height of its own; its fade-in and its hover fade (`.mark-banner-motion`) only under `useMotion()`; in
  the DOM (reading and Tab order) right after the card's heading; a tap or hover names the rows per place. The
  untitled title card has no banner (only a grey sliver fitted above it): its mark joins the next card's
  (Location, else Time). A mark that is a row's value (the Calendar row's) stays 14px in the row, with a red dot (`bg-danger`, a `surface` ring) when the outside
  calendar refused it. They show while a setting says so (Settings → Calendar); a row whose whole job is
  where the item goes (Calendar) always shows its own.
- **✨** (step 4, `ItemFill.tsx`): a 28px icon button beside the title (`text-fg-muted`, accent while its field is open or a fill waits — a bigger one pushes the title's hint onto a second line at 402px). Under the title it opens **Describe it…** (a field with no box, growing, with **Fill** `btn-sm` and ×) and, after a fill, one review line: an accent ✨, "Filled N fields" (`Truncate`), **Cancel** (ghost) and **Use these** (`btn-sm`). Each filled row carries a 14px ✨ after its label (`FillMark.tsx`, `data-tone="accent"`: work in flight, not a status) until it is kept or put back; an edit's heading line says "Not saved until you tap Use these". Both lines fade in with `motion-pop-in` only under `useMotion()`.
- **The last group** of an edit is **Delete Item** (`text-danger`, centred): it asks, deletes and offers
  Undo like every delete.

**Compact sheet pieces** (`plan-modal/fieldStyles.ts`, `fields.tsx`, `ItemFacts.tsx`), for a short form
that isn't the item screen (the supplements' schedule sheet, Food's amount and meal rows): every chip,
choice and text button from `fieldStyles.ts` has one height (32px on every pointer), `rounded-full` and
14px icons. `chipClass('set')` holds a value (a soft fill) and opens its editor (a time: the date picker, `TimeInput`); `chipClass('add')` offers one (a hairline outline);
`chipClass('value' | 'quiet' | 'remove')` are text buttons (a value with a `Menu`, "+ Notes", "No time").
A choice that must stay a native select (Repeat, `.claude/rules/planning.md`) is drawn as a chip
(`ChipSelect`): the select lies invisible over it, so a phone opens its own picker and the chip keeps the
chip's text size (a visible select is 16px on touch); a chip is as wide as its choice. Opened optional rows
are `FactRow`s (a short label beside a small `.input-sm` field), offered by `AddFact` ("+ Notes") — never a
row of empty pills, never a dashed box. Pickers: `choiceClass(active, …, 'sm')`; dates and times: §3's one date picker.

**Headless UI pieces** (`@headlessui/react` v2) — never hand-made open/close state for these. They
handle click-outside, Escape, focus trap, portal rendering and ARIA; anything portalled uses token
classes.

| Use case | Component | Notes |
|---|---|---|
| Modal / drawer | `ModalShell` / `SideDrawer`, never a raw `Dialog` | they wrap Headless UI `Dialog` with sheet, drag, Back and stacking built in |
| Search autocomplete | `Combobox` + `ComboboxInput` + `ComboboxOption`, its list **`FieldOptions`** | `immediate` goes on the root `<Combobox>` when options should show on focus; `data-[focus]:` styles the active option. The list is the shared field list (the default, below; `.claude/rules/ui.md` → Dropdowns): never a raw `ComboboxOptions` in new code. A list that only offers while a new thing is typed (`items/components/EarlierField`) keeps Enter, Tab, Home and End from the list until ↓ has chosen a line, and opens under what must stay readable (`gap`) |
| A choice from a list (a dropdown) | **`FieldSelect`** (`Listbox` underneath) | the shared field list for plain choices: the caller's button (a whole row, a chip), the list under it; on the item screen `SelectRow` / `SelectChip` (`plan-modal/`) |
| Floating action panel | `Popover` + `PopoverButton` + `PopoverPanel` | `anchor="top start"` / `"bottom start"` (Floating UI) |
| Dropdown menu | `Menu` + `MenuButton` + `MenuItems` + `MenuItem` | `anchor="bottom end"`; keyboard navigation built in |
| The ⋯ on every row of a long list (a day's rows, the To do rows; a new one uses it too) | **`RowMenu`** (`shared/ui/RowMenu.tsx`), with the row's `MenuItems` in it | the menu is built at the first tap: a day of 45 rows draws in about a third less work |

**Dropdowns: the shared field list is the default** (owner, 28.11.2026:
"İ loved the dropdown from "Show"/"Movie" selecting... I almodt want everything to use that type dropdown.."
— "Also make sure it is on design md so this is our default from now on"). Every dropdown or choice list in new or changed UI uses it: `FieldOptions`
(`shared/components/FieldOptions.tsx`) for a search, `FieldSelect` (`shared/components/FieldSelect.tsx`) for plain
choices. Several choices at once (a filter: Games' statuses) are its `FieldMultiSelect` — the list stays open while you
tick, its first line clears them; a choice may carry a `count` and stand under a `group` heading (platforms by maker),
and a list of many (`long`) scrolls instead of moving the page up to fit. One look and one behaviour (`useOptionsRoom.ts`): anchored under its row or field, the menu card
(`FIELD_LIST`), one line per choice — its words, a short hint line when it needs one (or why it can't be picked),
an icon before, ✓ after the one chosen; sized to what the keyboard leaves of the screen (`visualViewport`) — a
search's list up to 18rem, a plain choice's to all the room there is, cut in the middle of a row where even that is
too little, so it shows it scrolls — the row first scrolled up when its list doesn't fit under it, a list that still
can't fit goes above — never into the status bar (the Movie search's list covered the title and ran under the status bar,
27.11.2026). Headless UI keeps the keys and ARIA. Not dropdowns: segmented controls (Type Movie / TV / Cinema),
switches, date pills and the time wheel. Action menus (⋯, `Menu`) are lists of actions, not choices: they keep
`Menu` until the app-wide move is planned.

The item screen uses it everywhere (`verify-item-screen` §13). `verify-dropdowns` holds the app to it: a raw
`ComboboxOptions` / `ListboxOptions` or a native `<select>` only in today's files below — a new one anywhere fails,
and a file that moves comes off its list. **Migration backlog** — today's screens move later ("We will do that an other
time"):
- raw `ComboboxOptions` / `ListboxOptions`: `StopSearchInput`, `WhatField`, `AssignMealModal`, `RecipeModalFoodLink`,
  `RoutineFormParts`, `CommandPalette` (#667's To do later), `PropertyPills` (Dev Requests' fixed-position list),
  `CurrencyConverter`, `foodLogKit`, `ExerciseProgressChart`, `RelativeStrengthChart`;
- native `<select>`: done 25.12.2026. A plain list is `<Select value onChange>` with `<option>`s
  (`shared/components/Select.tsx`), written like the browser's own; it opens the shared field list, and stays the browser's
  own while its code isn't there (offline). Left: the invisible select over a chip (`plan-modal/fields.tsx`);
- action menus (`MenuItems`, 32 files): decide with the owner when the move is planned.

Reference files: `src/shared/modals/ModalShell.tsx` + `SideDrawer.tsx`,
`src/shared/components/FieldOptions.tsx` + `FieldSelect.tsx` (the field list),
`src/features/home/components/ruter/StopSearchInput.tsx` (Combobox, before the move),
`src/features/media/components/PlanThisButton.tsx` (Popover), `src/shared/components/SettingsMenu.tsx` (Menu).

**Render-time crashes.** One bad field shape turns into a TypeError during render, and without a
boundary React unmounts the whole tree — a blank page (how the PlayStation game popup once failed).
A `try/catch` around a fetch never sees it. Wrap any surface whose data shape isn't guaranteed (the
PlayStation and Steam tabs and popups, the Games detail blocks) in `ErrorBoundary`
(`src/shared/components/ErrorBoundary.tsx`): the failure stays inside its own card, is logged to
`app_error_logs` and offers Try again. Guard the fields too — the boundary is the backstop, not the
fix (e.g. treat a genres field as string-or-array, default missing counts).

**Non-modal floating windows** (the request composer) are not Dialogs: render them with `createPortal`
straight into `<body>` (outside `#root`), which Headless UI never marks inert and never treats as an
outside click. Drag with `useFloatingWindow` (`src/shared/hooks/`). Mark such UI with
`data-dev-request-ui` so page picking ignores it. A dropdown inside such a window is a `Listbox`
**without `anchor`** (an anchored list is always portalled into `#headlessui-portal-root`, onto the
menu layer — behind the window and any popup under it), `modal={false}`, placed `position: fixed` at
its button so the window's scroll area doesn't clip it (`PropertyPills` + `propertyPillsPlacement.ts`).

---

### Every form behaves the same (26.12.2026, owner: "More and deeper")

The behaviour below is the lead's pick; it follows what most forms already did.

- **Save** waits for the answer, closes, and a toast says the result. Refused: the popup stays with everything typed. While it
  saves, × and Cancel wait too (`dismissible={!saving}`, `FormFooter busy`).
- **Closing with something typed asks** "Discard your changes?" (Keep editing / Discard): ×, Cancel, outside, Escape, Back and
  the swipe down, through `useDirty` + `useGuardedClose`. Nothing typed: it just closes.
- **Enter** in a one-line field saves, **Ctrl/Cmd+Enter** saves from anywhere: `ModalShell onSubmit`. A field whose Enter does
  something of its own (it adds a line) stands in a `data-own-enter` box; there Escape closes the field, not the popup
  (`ownEnter`, shared/modals; `InlineForm` is such a row with its footer). What is typed in one counts for the popup's
  question (`useHoldUnsaved` inside, `useUnsavedRows` in the popup).
- **Save is never grey without a word.** It stays on; tapped too early, the footer says what is missing (`useFormProblem`,
  `FormFooter problem`), the field is marked `aria-invalid` (a red edge) and takes the focus. A link
  that isn't one: `linkIsBad` (shared/utils/linkProblem), only once it was changed.
- **A new thing starts with the cursor in its first field**, on a phone too: `autoFocus data-autofocus` on that field
  (`ModalShell` places it; Headless UI does it only with a mouse). An existing thing opens without a cursor, and so do pickers
  and the food logger, whose pictures a keyboard would cover. Whether the iPhone's keyboard comes up with it is up to iOS.
- **One tap, one save** (26.12.2026): a `Button` with `loading` (every save that shows a spinner) counts one tap in 600 ms
  (`shared/ui/oneTap.ts`), and so does Enter in a popup. On a slow phone the second of two hurried taps came before the spinner, or while the popup was already closing,
  and saved the thing twice. A button without `loading` (+250 ml) counts every tap.
- **A tap's answer is in sight:** when it stands elsewhere on the page (Media → Stats: a tile fills the titles at the end), the
  page goes there. A button that can't work now says why.
- **Today is alive** (26.12.2026): a component or hook that draws with today's date reads `useTodayStr()` (`shared/hooks/useToday`),
  never `todayStr()` or `new Date()` in its body, nor date-fns' `isToday`, and a `useMemo` names the day among its inputs. Nothing draws a
  page again at midnight by itself, so an app left open stayed on yesterday (Home's day card, Food's plan, Books' "Today").
  A day held in state that was today moves on with `useFollowToday`. In a tap's handler `todayStr()` is right
  (`verify-today`).
- **When a switch saves** (26.12.2026, the lead's rule, the owner's "Go"): on a settings page on the tap, with a toast that says what
  it did — also in a card whose fields have a Save of their own: the tap saves the switch alone and leaves what is typed there
  as it is. In a popup or form with a Save, everything waits for it. Two settings are such forms: a Kobo list (AutoWarmth's
  times and warmth), which the Kobo stores as one table, and the calendar areas, where Update Apple Calendar asks first and
  then writes to iCloud. While it saves the switch rests (`disabled`), and it goes back when the save failed.
- **"New X" ends with Add, "Edit X" with Save** and has the bin on its left.

### Rows, lists and messages, one way

- **⋯** starts with Edit, then the thing's own steps, a line, then Delete, red and last. The words alone: "Edit", "Delete".
- **Tapping a row** opens the thing.
- **The question** names it: `Delete “X”?` with Delete; off a list `Remove “X” from Y?` with Remove; an account
  `Disconnect X?` with Disconnect (`askDisconnect`, shared/modals: it says what stops, what stays and what is lost). A thing
  without a name (a watch, a cinema visit) stays `Delete this …?`. Without an Undo it adds "This can't be undone."
- **Undo** follows every delete, every taking off a list, every log and copy, every move and skip that code can take back.
- **Loading** is grey shapes of the rows, never "Loading…" in place of a list.
- **A search or filter with no match** says so and offers **Clear**; the filter sheet's own button is Reset.
- **Messages** say the thing first: "X added", "X saved", "X moved", "X deleted", "X removed from Y".

## 9. The shared popup system (entity modals)

One stack, one host, one hook. Any component, on any page, opens the same popup and it follows
the same path to the database.

```tsx
const modal = useEntityModal()
modal.open({ kind: 'task', id: task.id })                          // edit
modal.open({ kind: 'task', defaults: { title: 'Call dentist' } })   // create
modal.open({ kind: 'plan-block', blockId })                         // routes to its task or block
modal.open({ kind: 'food-log', date, slot: 'lunch' })
modal.open({ kind: 'media', tmdbId, mediaType, sequence })           // previous / next walk `sequence`
modal.open({ kind: 'media', mediaType: 'person', tmdbId })          // an actor's, a director's or a creator's page, in the same sheet
modal.open({ kind: 'game', id, sequence: () => ids })                // the same; a function, so 1,400 ids are never written down
modal.open({ kind: 'training-session', workoutId })                 // the one popup for a workout…
modal.open({ kind: 'training-session', plan: { kind, id, date } })  // …or a planned session
modal.open({ kind: 'health-workout', id })                          // an Apple Watch workout
modal.open({ kind: 'body-measurement', date })                      // a Hevy body entry (date optional)
if (!(await modal.confirm({ title: 'Delete this entry?', confirmLabel: 'Delete' }))) return
```

- `<ModalHost/>` is mounted once, in `AppShell`. It renders the
  stack from `useModalStore`, each entry lazily loaded (one code chunk per kind, via `lazyWithReload`:
  a chunk missing after a deploy reloads once, then shows `ModalChunkFailed`), inside an
  `ErrorBoundary` and `Suspense`. The first opening of a kind waits for its code, and React then holds it back up to
  300 ms; a page whose popup is opened all the time loads it ahead (`GAME_POPUP`: a `lazyPart` in `useIdlePreload`).
- The request union lives in `src/shared/modals/types.ts`; the kind → component map in `registry.ts`
  (a mapped type, so an unregistered kind is a compile error). Outside React, `entityModal` offers the
  same `open` / `close` / `confirm`.
- A popup opened by pressing a card or cover that carries `data-popup-origin=""` grows out of it and shrinks
  back into it on close (§7). The opener does nothing for it: no element, no option on `open`.

**Contract (non-negotiable):**

1. **Requests carry ids and prefill, never rows.** The popup re-reads its data through the feature's
   query hook (`useTaskById(id)`, `useTimeBlock(id)` …), so a stale list row can never be saved back.
   Adapters use two helpers from `shared/modals`: `useFirstLoaded(row, query)` freezes the first
   *fresh* row (a background refetch never re-seeds a form under the user's fingers, and a stale
   cached row is never trusted), and `<EntityModalPending query what>` renders the popup's own
   loading / "couldn't load" (with retry) / "no longer exists" states until then.
2. **Writes go through the feature's mutation hooks** (built on `useMutationWithFeedback`). No
   `supabase` import and no raw api call inside a popup file.
3. **Invalidation lives in the hook** (`invalidates: ['taskGraph']`), so every screen showing that
   entity refreshes — whichever page opened the popup.
4. Callbacks in a request (`onSaved`) only for cross-entity follow-ups (e.g. marking the source
   record as planned).
5. **Adding a kind:** add the request shape to `types.ts`, write `features/<x>/modals/<Name>EntityModal.tsx`
   exporting a component that takes `EntityModalProps<'kind'>` and renders `ModalShell`, register it in
   `registry.ts`. Then replace every hand-mounted copy of that popup with `modal.open(...)`. (The
   planning kinds — `task`, `time-block`, `schedule-block`, `plan-block` — live together in
   `shared/components/plan-modal/PlanEntityModals.tsx`.)
6. A route change closes the stack (a popup opened on one page never lingers over another).
7. A detail popup is compact: one stats row, collapsed rows that expand in place, secondary sections
   (e.g. Apple Watch) collapsed, and editing of a related entity behind a header ⋯ that opens that
   entity's own kind stacked above.
8. A popup that turns through a list (a title, a game) uses `usePopupSteps` + `<PopupBackSteps>` (`shared/modals`):
   Previous / Next walk the list it was opened from, a thing of the same kind opened inside takes its place, and Back
   returns to the one before.
9. A link from one popup to another opens it stacked, unless the popup right below already shows the
   target; then the link is Back (closes the top one).

---

## 10. Data & hooks

```
Component ──> feature hook (useX / useUpdateX) ──> feature api (xApi.ts) ──> Supabase / edge function
```

- **Components** render and call hooks. They never import `supabase`, never build query keys, never
  write `useQuery` inline for shared data, never toast a mutation's result themselves.
- **Hooks** (`features/<x>/hooks/`) wrap TanStack Query. Reads: `useQuery({ queryKey: qk.x.y(...),
  queryFn, staleTime: STALE.default })`. Writes: `useMutationWithFeedback`.
- **Api files** (`features/<x>/api/`) are the only place that talks to Supabase or an edge function.
  Pure logic (rules, aggregation) lives in import-free `*Rules.ts` / `*Aggregate.ts` modules that can be
  verified with a `scripts/verify-*.cjs` script.

**Query keys** come only from `qk` (`src/shared/query/keys.ts`). Entity namespaces have an `all`
root; grouping namespaces (`media`, `athlete`, `logs`, `external`) expose one root per entity instead
(`qk.media.watchedAll`, `qk.athlete.profile`). Adding a query = adding its builder there.

**Stale times** come only from `STALE` (`live` 30s · `short` 1m · `default` 5m · `long` 10m ·
`hour` · `day` · `never`). Rate-limited external APIs use `hour` and `refetchOnWindowFocus: false`.
A query whose widget is collapsed or hidden is `enabled: false`.

**Mutations** use `useMutationWithFeedback`:

```ts
return useMutationWithFeedback({
  action: 'update_task',                 // logError context (required)
  mutationFn: (p: Patch) => updateTask(p),
  successMessage: 'Task saved',          // the result — or silent: '<who reports it instead>'
                                         // (one of the two is required)
  loadingMessage: 'Saving…',             // optional; for slow writes
  invalidates: ['taskGraph'],            // domain groups or explicit qk keys
})
```

Errors are always toasted and logged to `app_error_logs`. **Callers never wrap `mutateAsync` in
their own `toast.error`** — use `try { await m.mutateAsync(v) } catch { return }` only to stop a
multi-step flow, or `withProgress(() => m.mutateAsync(v), { loading, success })` for per-call copy.
The mutation resolves when the write answers — its own answer is the result; `invalidates` refresh
in the background. A write that returns its row patches every cached list at once
(`shared/query/cachePatch.ts`); task tick/edit/focus are optimistic.

More on results (13.10.2026, owner: "after what the user does, a message by its outcome"):

- `silent: '<why>'` is for a write that something else reports (the delete flow, the plan editor's
  "Saved", a sheet's `withProgress`, an Undo toast) or that is not a user action (autosave while
  typing, a drag whose list shows the order, a lookup whose results are the answer). A hook used both
  alone and as a step of a bigger save takes `{ report: false }` (`useCreateTask`, `useUpdateTask`,
  `useMoveSlot`, `useUpdateProject`, `useUpdatePhase`, `useUpdateBlock`, `useCreateShopLink`).
- The message comes from the write's own answer and its input — never a second read. `refresh: 'wait'`
  only for a flow that reads the refreshed cache right after.
- Rollbacks use `snapshotCache` / `restoreCache` (`cachePatch.ts`); task writes apply the database's
  own rules before the answer (`todo/taskWrites.ts` → `applyTaskPatch`) and cancel in-flight reads.
  Google Tasks delivery and a task's Calendar title push run in the background; `requireUser()` reads
  the local session instead of asking the auth server before every save (RLS checks the id).
- An async action that is not a TanStack mutation at all (a button calling an api directly) uses the
  manual pattern: `const id = toast.loading('Saving…')`, then `toast.dismiss(id)` and
  `toast.success(…)` or `toast.error(err.message)`.

**Toasts** outside a mutation come from `toast` in `src/app/store.ts`: `success` · `error` ·
`warning` · `info` · `loading` (stays until `toast.dismiss(id)`) · `undo(message, onUndo)` (a
success with an Undo button). They last 3s (errors 5s, undo 6s); a plain toast with the same text
as one on screen replaces it, render through the shell's `<Toaster>` (above the tab bar on phones,
bottom-left of the content elsewhere) and take their colour from a tone. The toaster renders into
`<body>`, outside `#root` (like the request composer, §8): a toast's Undo works over an open popup and
a tap on it never closes that popup (in `#root` it counted as a press outside — Food's logger stays
open after a one-tap log and offers Undo there).

**Invalidation groups** (`src/shared/query/invalidate.ts`): `taskGraph`, `schedule`, `nutrition`,
`recipes`, `episodeWatched`, `media`, `training`, `aiWrite`, `saveUndone` (every query — an undone
save can have changed any table). Name what happened, not which keys.

**One action, one hook.** If two screens perform the same write (mark an episode watched, log a
food, toggle a task), they call the same hook — never two copies with different invalidation.

---

## 11. Writing

Sentence case everywhere ("Log food", not "Log Food"). Name things the way the user thinks of them.
Buttons are verbs; toasts confirm in past tense ("Saved", "Deleted", "Logged 420 kcal"); errors say
what failed and what to do. Numbers carry units. No exclamation marks, no apologies, no emoji in
chrome. English in the product (`AGENTS.md`).

**Numbers and lengths of time are written one way** (owner, 26.12.2026: "Continue for more", after "same thing with different
visuals they should look identical"; the forms are the lead's pick):

| What | Written | By |
|---|---|---|
| A number | `1 035`, `14 990 NOK`, `72.5 kg`: a space between thousands (it never breaks the line), a point before decimals | `num` · `withUnit` (`shared/utils/number.ts`) |
| A percentage | `46%`, `−0.2%`: no space | `pct` |
| How long | `1h 5m`, `45m`, `2h`, `40s`, `1m 30s`: no leading zeros, no empty parts | `formatDurationMinutes` · `formatDurationSeconds` · `formatSeconds` (`shared/utils/formatDuration.ts`) |
| Minutes as a unit | a bus in `5 min`, `150 min` of activity a week, a field you type minutes in, a wake time `± 20 min` | — |

| How many days | `today`, `yesterday`, `5 days ago`, `3 months ago`; `tomorrow`, `in 5 days`; a day by name is `Today` / `Yesterday` / `Tomorrow`, else `Wed 08.10.2026`; a small chip says `2d overdue` | `daysAgo` · `inDays` · `dayName` (`shared/utils/dayWords.ts`) |
| Nothing there | `—` (`–` is only the dash inside a range) | — |

What the phone reads aloud keeps plain digits (`briefRules` `say`).

**"…" is for something going on** ("Saving…") and after a list of examples ("Milk, batteries…"). A button, a menu line, an
option or a field's hint has none. A message has no ✓ or emoji of its own (the toast has its icon), and a missing name is
always "Give it a name".

---

## 12. Accessibility & touch

- Touch targets: the primitives grow on touch screens (`[@media(pointer:coarse)]:min-h-[44px]`); a custom control never grows if that pushes its row onto a new line — compact wins.
- Visible keyboard focus (`:focus-visible` accent outline following the control's radius); inputs use
  the accent halo instead.
- Icon-only buttons have a label; decorative icons are `aria-hidden`. A hover tooltip (`title`) always has a touch path: the long press (`app/longPressTips.ts`, §5) or a word beside the icon.
- Colour is never the only signal: a status also has a label or icon.
- Contrast: body text ≥ 4.5:1 on its surface in both themes (`fg-faint` is decoration only).
- Tab rows and segmented controls use proper roles (`tablist`/`tab`, `aria-selected` / `aria-pressed`).
- An outgoing link shows where it goes before it opens (owner, 10.11.2026): its address on screen, or a popover with the whole address and **Open** when the link is built by the app (Shop's "Look on FINN", `LookElsewhere`); a short host with ↗ carries the whole link in its `title` (a rule's source, `SourceLink`). A link the app builds from data is checked again where it is built (https, on its own host — `searchLinkFor`), opened by the owner in a new tab with `rel="noopener noreferrer"`, and never fetched by the app.

---

## 13. Checklist for any new screen or component

- [ ] Only token classes (no hex, no `gray-*`/`amber-*`/`bg-white`, no `text-[13px]`-style sizes).
- [ ] Built from `src/shared/ui` primitives; status via tones; charts via `useChartColors`.
- [ ] Works at 402 / 1469 / 2450px, light and dark, with no horizontal overflow.
- [ ] Nothing cut or out of place at Display scale 80 % and 125 % (§3): no fixed rem width a text must fit.
- [ ] Checked in the phone layout: compact, no extra lines, nothing squashed; hover-only actions have a touch path.
- [ ] Loading, empty and error states present; loading copies the loaded geometry, so nothing moves when the data lands (§5).
- [ ] Entity popups opened with `useEntityModal`; local sheets use `ModalShell`; no native dialogs.
- [ ] Data through hooks → api; keys from `qk`; stale from `STALE`; writes via `useMutationWithFeedback`
      with `invalidates`; no caller-side mutation toasts.
- [ ] New nav entry added to `navigation.ts` only.
- [ ] Motion respects reduced-motion; runtime-only CSS lives outside `@layer`.
- [ ] Cut text uses `<Truncate>`; JS motion is gated by `useMotion()`.
- [ ] A chart takes its draw from `useChartDrawIn`; a card or cover that opens an entity popup carries `data-popup-origin=""` (§7).
- [ ] Page laid out with `PageBoard`; at 1469/2450 at most one side track empty.
- [ ] A new page passes its header art (§6.5).
