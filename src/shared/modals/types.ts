// ─────────────────────────────────────────────────────────────────────────────
//  Entity modals — the typed request contract (docs/design/THEME.md §9).
//
//  Any component opens a popup with   useEntityModal().open({ kind, … })
//  and the ONE <ModalHost/> renders it. Rules:
//   1. A request carries ids and prefill only — never a row. The modal loads
//      its data by id through the feature's own query hook, so a stale row from
//      a list can never be saved back.
//   2. Writes go through the feature's mutation hooks (useMutationWithFeedback).
//      No supabase.* / raw api call inside a modal file.
//   3. Cache invalidation lives in the hook, not the modal.
//   4. `onSaved`-style callbacks only for cross-entity follow-ups.
//  Adding a kind = one line here + one line in registry.ts + the adapter.
// ─────────────────────────────────────────────────────────────────────────────

import type { PlanDefaults, PlanModalConfig, PlanSource, PlanResult } from '../components/plan-modal'
import type { MealSlot } from '../../features/recipes/types'
import type { MediaRef, MediaType } from '../../features/media/types'
import type { TrainingPlanRef } from '../../features/training/api/trainingPlanApi'
import type { RecordFact } from '../../features/shop/shopSuggestions'
import type { ReceiptFill, ReceiptRead } from '../../features/ai/claude/featureRules'
import type { SaleDefaults } from '../../features/shop/receiptRead'
import type { SoldDone } from '../../features/shop/components/owned/SellSheet'
import type { ShopItem } from '../../features/shop/types'
import type { CreateBatch, WishDefaults } from '../../features/shop/components/record/createDraft'

export type EntityModalRequest =
  // One item (migration 155): these four open the same Add sheet (plan-modal/
  // PlanEntityModals) — a task, a one-off block, a repeat; the kind only says
  // which row the id names and what a new item starts with.
  | { kind: 'task'; id?: string; defaults?: PlanDefaults; config?: PlanModalConfig; source?: PlanSource; onSaved?: (r: PlanResult) => void }
  | { kind: 'time-block'; id?: string; defaults?: PlanDefaults; config?: PlanModalConfig; source?: PlanSource; onSaved?: (r: PlanResult) => void }
  /** `occurrenceDate`: the day of the repeat it was opened on — the sheet then offers This day | All days. */
  | { kind: 'schedule-block'; id?: string; occurrenceDate?: string; startScope?: 'day' | 'all'; defaults?: PlanDefaults; config?: PlanModalConfig; source?: PlanSource; onSaved?: (r: PlanResult) => void }
  /** A one-off block by id, opened as its task's item when it has one. */
  | { kind: 'plan-block'; blockId: string }
  // Food.
  /** Log food (basket logger). `query` prefills the search box; `groupId` opens a dish (its rows) as Edit meal. */
  | { kind: 'food-log'; date: string; slot?: MealSlot; query?: string; groupId?: string }
  /** Edit one diary row, loaded by id. */
  | { kind: 'food-log-edit'; entryId: string; date: string }
  /** Plan a meal into a slot; with `entryId`, edit that planned row. */
  | { kind: 'meal-plan'; date: string; slot: MealSlot; entryId?: string }
  /** Recipe editor: create without `id`. */
  | { kind: 'recipe'; id?: string }
  | { kind: 'recipe-view'; id: string }
  /** Nutrition goals editor; `date` feeds the coach (default today). */
  | { kind: 'day-targets'; date?: string }
  /** A supplement schedule (migration 160): create without `id`; `defaults.title` prefills a new one. */
  | { kind: 'supplement-schedule'; id?: string; defaults?: { title?: string } }
  /** A day's supplement dose sheet — Taken now · Taken at… · Skip · Snooze (a reminder's tap opens it).
   *  Without `scheduleId`: every dose of the day still open. */
  | { kind: 'supplement-dose'; date: string; scheduleId?: string | null; time?: string | null }
  // Other features.
  /** `sequence`: the list it was opened from, in on-screen order — the popup's previous / next. */
  /** A film or a show by its TMDB id; `person`: an actor's, a director's or a creator's page, by theirs. */
  | { kind: 'media'; tmdbId: number; mediaType: MediaType | 'person'; sequence?: MediaRef[] }
  /** One game, from any page. `sequence` answers the ids of the list it was opened from (asked once, as it opens: the
   *  Library is over a thousand games, and a function is left out where a request is written down). */
  | { kind: 'game'; id: string; sequence?: () => readonly string[] }
  /** One training session: a logged Hevy workout (`workoutId`) or a planned
   *  one (`plan` — a recurring occurrence has no row, so it carries its day). */
  | { kind: 'training-session'; workoutId?: string; plan?: { kind: 'block' | 'recurring'; id: string; date: string }; taskId?: string }
  // Move or skip one planned training session — the same sheets from every
  // view (features/training/modals/TrainingPlanSheets). Move's `toDate`:
  // the day it starts on ("Plan it" for a picked day moves the open plan there).
  | { kind: 'training-plan-move'; plan: TrainingPlanRef; toDate?: string }
  | { kind: 'training-plan-skip'; plan: TrainingPlanRef }
  /** One exercise (a Hevy template): its picture and demo, muscles and Hevy's
   *  own history of it. `title` is prefill for one the library here lacks. */
  | { kind: 'exercise'; templateId: string; title?: string }
  /** One Apple Health workout (Health → Workouts), with its matching Hevy session. */
  | { kind: 'health-workout'; id: string }
  /** Log or edit a Hevy body measurement; `date` opens that day's row (default today). */
  | { kind: 'body-measurement'; date?: string }
  | { kind: 'wish'; id: string }
  /** A birthday, an anniversary or another yearly day (important_dates, 254): add without `id`. */
  | { kind: 'important-date'; id?: string }
  /** One paid service (service_subscriptions, 115), by id: what a renewal's notice opens. */
  | { kind: 'subscription'; id: string }
  /** A goal of a year (255) by `id`, or a new one of that year. */
  | { kind: 'goal'; year: number; id?: string }
  /** A Shop item: open by `id` (a wishlist row as its record; `fact` opens that fact's editor — an old "Could sell for"'s "update it"), or add one (`defaults` picks the list, a title, a category, a store, a general wish). */
  | { kind: 'shop-item'; id?: string; fact?: RecordFact; section?: 'money' | 'purchase'; defaults?: { list?: 'wishlist' | 'quick'; general?: boolean } & WishDefaults }
  /** Sell or give away one of your things (with its accessories), and where the money goes. */
  /** `sale`: the amount, currency, day and money target a read receipt gives; `onSold` runs once the sale is saved, with what it wrote. */
  | { kind: 'shop-sell'; id: string; sale?: SaleDefaults; /** The money link the sale itself made (`to`: the thing the money went to), and the thing sold. */ onSold?: (done: SoldDone) => void }
  /** A thing's money chain: what earlier sales passed on, and "Try other prices". */
  | { kind: 'shop-chain'; id: string }
  /** Quick-add accessories to one of your things (or to a wish). */
  | { kind: 'shop-accessory'; itemId: string }
  /** Add a model to a general wish ("a tablet with a pen" → iPad Air). */
  | { kind: 'shop-model'; wishId: string }
  /** Add something you own (or had), with ≈ dates: the record's popup in create mode (`ShopCreate`). `batch`: the lines of the read receipts (several files), one draft each ("1 of 3") — a bought line, or a sold line that matches none of your things as "I had it" with the day it left and the amount required; each through the same autofill facts a receipt photo uses. `onSaved` runs once a thing is saved. */
  | { kind: 'shop-own'; had?: boolean; /** The lines of a read receipt: one draft each in the one popup ("1 of 3"). */ batch?: CreateBatch; onSaved?: (item: ShopItem) => void }
  /** Tidy up info: AI suggests a cleaner name, brand, model and category; you review each field. `ids`: those things (one from its record's ⋯); left out: all your wishes and things. */
  | { kind: 'shop-tidy'; ids?: string[] }
  /** Read receipts (up to 5 photos or PDFs at once): one list of their lines, each Bought or Sold; the ticked Bought ones open the create popup together ("1 of 3"), a Sold one opens Sell with its values (or "I had it"), and the sold money can be linked to the bought things. */
  | { kind: 'shop-receipt'; /** Files already picked (kept in memory only; the popup takes the first 5 and says so): listed as waiting, the owner starts the read after the cost line. */ files?: File[] }
  /** Build a money chain in one go (bought → sold → bought…); `fromId`: go on from that saved thing that left. */
  | { kind: 'shop-chain-builder'; fromId?: string }
  /** Something's wrong with one of your things: the complaint right, the letter, repair or replace, money back. */
  | { kind: 'shop-complaint'; id: string }
  /** Everything you own and its value, as a CSV file or a print. */
  | { kind: 'shop-insurance' }
  /** Every money chain in one list (the Shop header's ⋯): a tap opens that chain's popup. */
  | { kind: 'shop-chains' }
  /** Just bought: online or in a shop, the store, Arrived, return by and complain by with their reasons, the receipt note. */
  /** `receipt`: the read receipt this wish was bought on (Read a receipt): it fills the sheet through the same path a receipt photo does. */
  | { kind: 'shop-just-bought'; id: string; receipt?: { fill: ReceiptFill; read: ReceiptRead } }
  /** Money to claim on a thing (price protection, cheaper while returnable): how, and "Got 500 back". */
  | { kind: 'shop-claim'; id: string }
  /** Shop's stores and marketplaces with their rules, and the deal days (a drawer; from the Shop header's ⋯). */
  | { kind: 'shop-stores' }
  /** A project's details by `id`, or a new project from a template (no id). */
  | { kind: 'project'; id?: string }
  /** Add a phase to a project, or edit one by `id`. */
  | { kind: 'project-phase'; projectId: string; id?: string }
  /** Add a block to a project (`blockKind` preselects its kind), or edit one by `id` (a table's columns). */
  | { kind: 'project-block'; projectId: string; id?: string; blockKind?: 'table' | 'log' | 'decisions' | 'pages' | 'links' }
  /** Add an entry to a block (a row, a log entry, a question, a page, a link), or open one by `id`. */
  | { kind: 'project-entry'; projectId: string; blockId: string; id?: string }
  /** Football (163): "+ Follow" — find a team or tournament on ESPN. */
  | { kind: 'football-follow' }
  /** A club: standing, form, next match, squad. `league` is where ESPN reads it (its own league when left out). */
  | { kind: 'football-team'; teamId: string; league?: string }
  /** One player of a club's squad (`league`: the squad's). */
  | { kind: 'football-player'; teamId: string; league: string; playerId: string }
  /** A match: score or kick-off, goals, line-ups, venue, Plan it. */
  | { kind: 'football-match'; eventId: string; league: string }
  | { kind: 'memory'; id: string }
  /** One book in the Books library (books, migration 126). */
  | { kind: 'book'; id: string }
  /** Undo one save of the activity log (its transaction): the preview, then the undo (migrations 150/151). */
  | { kind: 'undo-save'; txId: number }
  /** The job day's question on tick (225): Home / Office tick the day with its Where, On leave skips it (an optional
   *  reason). `leave`: open on On leave (the Diary's Check your day). It acts itself (useAnswerJobDay); Cancel does
   *  nothing. */
  | { kind: 'job-day'; scheduleBlockId: string; date: string; title: string; taskId?: string | null; leave?: boolean }
  // Generic.
  | { kind: 'confirm'; title: string; message?: string; confirmLabel?: string; cancelLabel?: string; destructive?: boolean; resolve: (ok: boolean) => void }

export type ModalKind = EntityModalRequest['kind']
export type RequestOf<K extends ModalKind> = Extract<EntityModalRequest, { kind: K }>

/** What every registered modal receives. It never receives a row — it loads by id. */
export interface EntityModalProps<K extends ModalKind> {
  request: RequestOf<K>
  onClose: () => void
}
