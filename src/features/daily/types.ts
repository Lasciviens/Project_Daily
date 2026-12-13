import type { RepeatKind, RepeatUnit } from './recurrence'

/** An item's calendar fields (migration 193), on its slot and on its repeat — read through calendarEventRules'
 *  event* readers (a stored value is input) and items/itemCalendarFields for the screen. Missing before 193. */
export interface ItemCalendarColumns {
  /** Alert and Second Alert: minutes before (Apple's list; all day: day offsets at 09:00); [] = none; null = the area's own. */
  alerts?:         number[] | null
  /** Show As: null = by its length (Busy with one, Free without and all day). */
  show_as?:        'busy' | 'free' | null
  /** Its own https link (Apple's URL field); null = the link to its day in the app. */
  url?:            string | null
  /** Travel Time: 0 = none, 5–120 minutes; null = automatic (Time to Leave from the place's pin). */
  travel_minutes?: number | null
}

export interface ScheduleBlock extends ItemCalendarColumns {
  id:           string
  user_id:      string
  title:        string
  days_of_week: number[]    // 0=Sun … 6=Sat
  start_time:   string      // 'HH:MM:SS'
  end_time:     string
  color:        string
  category:     TimeBlockCategory
  /** First date this template may render on (migration 081, 'yyyy-MM-dd') —
   *  a recurring block used to have NO date bounds and so fabricated
   *  occurrences all the way back through history. Optional in the type
   *  because a pre-081 row simply doesn't carry it, and the projection
   *  treats that as "no lower bound" (the old behaviour). */
  effective_from?: string
  /** Days left out (migration 142): each became a one-off plan of its own. */
  except_dates?: string[]
  /** How it repeats (migration 146; missing before it = 'weekly'). The one
   *  reader is recurrence.ts (occursOn) — see its header for each kind. */
  repeat_kind?:     RepeatKind
  /** 'interval' only: every N (1–99) days / weeks / months. */
  repeat_interval?: number | null
  repeat_unit?:     RepeatUnit | null
  /** 'dates' only: the hand-picked days ('yyyy-MM-dd'). */
  repeat_dates?:    string[] | null
  /** Retired with Google Calendar (147 → 208): always null since 25.11.2026. Kept until the owner agrees to drop it. */
  google_calendar_event_id?: string | null
  /** Retired with Google Calendar (147 → 208): always null. */
  google_calendar_horizon?:  string | null
  /** The zone Google's series was made in (147) — the plan's zone when it
   *  names none of its own (calendarSeries.planTimeZone). */
  google_calendar_time_zone?: string | null
  /** The zone the plan's times are in (183): the phone's when it was made,
   *  changed only by the owner in the sheet. Missing/null = the home zone. */
  time_zone?: string | null
  /** Where the plan happens (186): {name, locality?, lat?, lon?, id?} as stored — read through items/itemPlace.placeOfRow. */
  place?: unknown
  /** End Repeat (193): the last day it may occur, included; null = never. With repeat_count, the database's Nth day. */
  repeat_until?: string | null
  /** End Repeat "after N times" (193): 1–999; null = no count. */
  repeat_count?: number | null
  /** My job (225): the one Work repeat whose day asks Home / Office / On leave when ticked. Missing before 225. */
  is_job?: boolean
  /** Retired with Google Calendar (148 → 208): always null. */
  google_calendar_from?: string | null
  /** One item (155; missing before it): false = a time with no length —
   *  blocks no time, Free on the calendar; end_time is then start + 15 min, nominal.
   *  NOTE: since 155 start_time and end_time may BOTH be null — a repeat with
   *  no time (an all-day series). Readers must guard (`start_time == null`). */
  busy?:          boolean
  /** The area whose Apple Calendar holds its series (173); null = none there. Read-only here (no assistant write names it). */
  icloud_area?:   string | null
  /** 'calendar' | 'none' (155); null = saved before 155 (on Google when google_calendar_event_id is set). */
  google_target?: 'calendar' | 'none' | null
  /** What a ticked-off day of it becomes (155); null on older rows. */
  domain?:        'personal' | 'work' | 'media' | null
  priority?:      'low' | 'medium' | 'high' | null
  notes?:         string | null
  created_at:   string
  updated_at:   string
}

export type TimeBlockCategory = 'daily' | 'training' | 'media' | 'games' | 'work' | 'projects' | 'football' | 'other'

export interface TimeBlock extends ItemCalendarColumns {
  id:               string
  user_id:          string
  date:             string
  title:            string
  start_time:       string | null
  duration_minutes: number
  color:            string
  category:         TimeBlockCategory
  /** The ONLY representation of "linked to a Task" (migration 077) — never
   *  source_type='task'. At most one block per task (DB-enforced). */
  task_id?:         string | null
  /** The originating real-world entity this block was planned FROM (movie /
   *  training_session / project_item / tv_episode / calendar / manual) —
   *  independent of task_id, and never 'task' (migration 077 removed that
   *  value from the CHECK — it was a polymorphic overload of this column). */
  source_type?:     string | null
  source_id?:       string | null
  // Only stamped when a single specific TV episode was planned (never for a
  // multi-episode batch plan) — source_id alone only identifies the show,
  // not which episode, so this is what lets a DB trigger match "this episode
  // was marked watched" back to the one planned time_block for it.
  season_number?:   number | null
  episode_number?:  number | null
  notes:            string | null
  google_calendar_event_id?: string | null
  /** The weekly plan (schedule_blocks) whose day this block replaces, and
   *  that day (migration 142): one occurrence turned into a plan of its own. */
  schedule_block_id?: string | null
  occurrence_date?:   string | null
  /** false: a time with no length ("at 14:00") — the slot doesn't block time
   *  and its Google event is Free (migration 155; duration_minutes then holds
   *  a nominal 15). Missing before it = busy. A slot with no start_time is
   *  the item's day with no time (its all-day presence on Google Calendar). */
  busy?:            boolean | null
  /** The zone its date and time are in (183): the phone's when it was made,
   *  its plan's for a day split off a plan. Missing/null = the home zone. */
  time_zone?:       string | null
  /** Where the slot happens (186): {name, locality?, lat?, lon?, id?} as stored — read through items/itemPlace.placeOfRow. */
  place?:           unknown
  /** An iPhone event over several days (220, D9): an all-day one's last day, or a timed one's past 24 hours (kept from
   *  its length by the database). Null/missing: one day. Read through itemRules.spanLastDay / spanDay. */
  end_date?:        string | null
  /** The area whose Apple Calendar holds its event (173); null = none there. Read-only here (no assistant write names it). */
  icloud_area?:     string | null
  /** Its linked task's status — only on the training-range read
   *  (fetchTrainingBlocksRange): a trained session (task done) is no longer "next". */
  task_status?:     'open' | 'in_progress' | 'waiting' | 'done' | 'cancelled' | null
  /** Its linked task's Hevy workout and routine (141), on the same reads. */
  task_workout_id?: string | null
  task_routine_id?: string | null
  /** 'missed' (156): its task is a day that passed unticked — read as a past open plan, never a skip. */
  task_closed_reason?: string | null
  /** Its training task's first day (167): its week is that day and the next six. */
  task_first_plan_date?: string | null
  created_at:       string
  updated_at:       string
}

export interface CreateTimeBlockInput {
  date:             string
  title:            string
  start_time?:      string | null
  duration_minutes: number
  color?:           string
  category?:        TimeBlockCategory
  task_id?:         string
  source_type?:     string
  source_id?:       string
  season_number?:   number
  episode_number?:  number
}

/** Patch for an existing one-off time_block — every field the row actually
 *  has, so a title/duration/category edit can propagate to a linked Google
 *  Calendar event exactly like a date/time edit already does. */
export interface UpdateTimeBlockInput {
  date?:                      string
  start_time?:                string | null
  title?:                     string
  duration_minutes?:          number
  category?:                  TimeBlockCategory
  color?:                     string
  /** false: no length (155). */
  busy?:                      boolean | null
  /** Show As and the alerts (193): a change of either is pushed to its Google event. */
  show_as?:                   'busy' | 'free' | null
  alerts?:                    number[] | null
  google_calendar_event_id?:  string | null
  /** Only ever set on an edit that links a previously-standalone block to a
   *  freshly-created Task ("Also add to Tasks" on an existing block) — see
   *  ScheduleTab's own comment for why this is now unambiguous. */
  task_id?:                   string | null
}

/** The repeat columns a planner save writes (planModal.config's repeatRowFromForm). */
export interface RepeatRow {
  days_of_week:    number[]
  repeat_kind:     RepeatKind
  repeat_interval: number | null
  repeat_unit:     RepeatUnit | null
  repeat_dates:    string[] | null
}

