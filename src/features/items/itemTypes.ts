// One item: a task, its optional slot (time_blocks) and its optional repeat
// rule (schedule_blocks), saved and shown as one thing (migration 155).
// The shared contract between the data layer and the screens — extend it,
// don't rename. Background: docs/features/tasks.md, planning-calendar.md.

import type { ItemPlace } from './itemPlace'
import type { ItemDetails } from './categoryDetails'
import type { AfterDone } from '../todo/afterDone'

/** Where the item lives on Google. Old rows (null) keep today's behaviour until their next save. */
export type GoogleTarget = 'tasks' | 'calendar' | 'both' | 'none'

export interface RepeatInput {
  kind: 'weekly' | 'monthly' | 'interval' | 'dates'
  daysOfWeek?: number[]
  interval?: number
  unit?: 'day' | 'week' | 'month'
  dates?: string[]
  /** YYYY-MM-DD */
  startsOn: string
}

/** End Repeat (193): on a day (the last day it may occur, included) or after N times (1–999). Never = null. */
export type RepeatEnd = { until: string } | { count: number }

/** What a task plans (210's link columns on tasks): one thing per task, checked as the caller's own by the database. */
export type ItemLinkKind = 'movie' | 'tv' | 'shop_item' | 'wish' | 'football' | 'game' | 'book' | 'training'
/** `training`'s id is a Hevy routine id; the rest are uuids. A TV link names one episode with both numbers, or the show.
 *  A football match not recorded yet goes as its ESPN facts (211): the save writes its record and the link together. */
export type ItemLink =
  | { kind: ItemLinkKind; id: string; season?: number; episode?: number }
  | { kind: 'football'; match: FootballMatchRef }
/** A match as `app_save_item` takes it (211): ESPN's event id and league slug, the kick-off (UTC), whether its time is set. */
export interface FootballMatchRef { eventId: string; league: string; kickoffAt: string; timeValid: boolean }

export interface ItemInput {
  /** Editing an item that has a task. */
  taskId?: string | null
  /** Its slot, if any. */
  blockId?: string | null
  /** Editing a repeating item. */
  scheduleBlockId?: string | null
  /** For a repeat: 'day' edits one occurrence (needs occurrenceDate), 'all' the rule. */
  scope?: 'item' | 'day' | 'all'
  occurrenceDate?: string | null
  title: string
  notes?: string | null
  domain: 'personal' | 'work' | 'media'
  priority: 'low' | 'medium' | 'high'
  /** YYYY-MM-DD; null = no date. */
  date: string | null
  /** HH:MM; null = anytime. */
  time: string | null
  /** null = doesn't block time. */
  durationMinutes: number | null
  deadline?: { date: string; time: string | null } | null
  repeat?: RepeatInput | null
  /** It comes back this long after it is done (256): a one-off with no length, never beside `repeat`. null = it doesn't;
   *  absent = keep. */
  repeatAfter?: AfterDone | null
  google: GoogleTarget
  /** A Google Tasks list: its local id (google_task_lists.id, what the sheet
   *  resolves) — a name is found or made on Google by useSaveItem. */
  googleTaskList?: string | null
  /** The task's own labels (migration 180); absent = keep them as they are (a repeat's rule has none). */
  labels?: string[]
  /** The zone the item's day and time are in (183, an IANA name). A new item's is the phone's; an edit sends one only
   *  when the owner picked another — absent or null = keep the item's (the database gives a new one the phone's). */
  timeZone?: string | null
  /** Where it happens (186): a slot's or repeat's place. Absent = not known here, so the save keeps the item's; null = none. */
  place?: ItemPlace | null
  /** Alert and Second Alert (193), on its slot or repeat: minutes before, in order (Apple's list; all day: day offsets
   *  at 09:00); [] = none; null = the area's own alert. Absent = keep the item's. */
  alerts?: number[] | null
  /** Show As (193): null = by its length (Busy with one, Free without and all day). Absent = keep. */
  showAs?: 'busy' | 'free' | null
  /** Its own https link (193) — Apple's URL field; null = none (the link to its day). Absent = keep. */
  url?: string | null
  /** Travel Time (193): 0 = none, 5–120 minutes; null = automatic (Time to Leave from the place's pin). Absent = keep. */
  travelMinutes?: number | null
  /** End Repeat of a repeat's rule (193): null = never. Absent = keep; ignored for one day of a repeat. */
  repeatEnd?: RepeatEnd | null
  /** An iPhone event over several days (220, D9): an all-day one's last day (included); null = one day. Absent = keep
   *  its span (a start moved keeps its length). Only an iPhone calendar's event takes one (the database refuses others). */
  endDate?: string | null
  /** The task's origin (tasks.source_type vocabulary: tv_series, not
   *  tv_episode); `id` may be null (a training session with no routine). */
  source?: { type: string; id: string | null } | null
  /** Inbox / Today / Backlog when a screen keeps sections (the Tasks tab); otherwise
   *  itemRules.sectionForItem decides from the day. */
  section?: 'inbox' | 'today' | 'backlog' | null
  /** The slot's (and a repeat's) look: category and colour; left out = kept (new: from the domain). */
  category?: string | null
  color?: string | null
  /** tasks.start_date, a window's opening edge; left out = kept. */
  startDate?: string | null
  /** The slot's own origin when it differs from the task's (time_blocks.source_type
   *  vocabulary — a TV episode with its numbers; 077). */
  blockSource?: { type: string; id: string | null; seasonNumber?: number; episodeNumber?: number } | null
  /** The thing this task plans (210): saved with the item in one transaction (app_save_item's p_link). Absent = keep;
   *  null = take its movie, show or game off (215: sent as {"kind":"none"}, with the details). */
  link?: ItemLink | null
  /** The item's category and its add-on fields (215, items/categoryDetails.ts): saved with the item in one transaction
   *  (app_save_item's p_details). Absent = keep; null = none. A repeat's rule has no task: it keeps none. */
  details?: ItemDetails | null
}

export interface SavedItem {
  taskId: string | null
  blockId: string | null
  scheduleBlockId: string | null
  /** A new item (not an edit). */
  created?: boolean
  /** Set when the save edited one day of a repeat. */
  occurrenceDate?: string | null
  /** What a caller's `after` read back once the save was done (useSaveItem). */
  after?: unknown
}

export interface ConvertPreview {
  futureStandaloneBlocks: number
  pastStandaloneBlocks: number
  plans: number
  tasksWithSlots: number
  examples: { title: string; date: string }[]
  /** Planned episodes left as they are: watching one removes its slot (043/149). */
  autoClearedEpisodes?: number
}

/** What "Convert old items" did; its own Undo takes `conversionId`. */
export interface ConvertResult {
  converted: number
  conversionId: string | null
}

export type RepeatDayAction = 'done' | 'skip' | 'undo'

export interface RepeatDayInput {
  scheduleBlockId: string
  /** YYYY-MM-DD: the day of the repeat (its own day, even if it was moved). */
  date: string
  action: RepeatDayAction
  /** For the toast: the item's title. */
  title?: string
}

/** A Google choice that can't be saved for this item (blocked) or is said in the sheet (warning). */
export interface GoogleTargetProblem {
  level: 'blocked' | 'warning'
  message: string
}

/** What a delete acts on (any of the ids the screen has). */
export interface DeleteItemTarget {
  taskId?: string | null
  blockId?: string | null
  scheduleBlockId?: string | null
  /** The repeat's day, for scope 'day'. */
  date?: string | null
  /** The item's title (said under the question). */
  title?: string
}

export type DeleteItemScope = 'item' | 'day' | 'all'
