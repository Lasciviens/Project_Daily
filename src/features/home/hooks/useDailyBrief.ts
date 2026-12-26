import { useMemo } from 'react'
import { differenceInCalendarDays, parseISO } from 'date-fns'
import { formatDate, formatWeekday } from '../../../shared/utils/dateFormat'
import { buildDailyBrief, type BriefInput, type BriefSectionId, type DailyBrief } from '../briefRules'
import { hoursFromNow, weatherLabel, type WeatherData } from '../api/weatherApi'
import { useTodayOverview } from './useTodayOverview'
import { useWeather } from './useWeather'
import { useWeatherExtras } from './useWeatherExtras'
import { useCurrencyRates } from './useCurrencyRates'
import { useWeekTrainingStats } from './useWeekTrainingStats'
import { useDayTasks } from '../../todo/hooks/useTodos'
import { isOverdueOn } from '../../todo/taskRules'
import { useDayNutrition } from '../../daily/hooks/useDayNutrition'
import { useDayTargets } from '../../daily/hooks/useDayTargets'
import { useWaterDay } from '../../daily/hooks/useWater'
import { useTVSeries } from '../../media/hooks/useTVSeries'
import { useMovies } from '../../media/hooks/useMovies'
import { useNextEpisode } from '../../media/hooks/useNextEpisode'
import type { UserTVEntry } from '../../media/types'
import { useAthleteProfile } from '../../training/hooks/useAthleteProfile'
import { useHourNow } from '../../../shared/hooks/useHourNow'
import { num } from '../../../shared/utils/number'
import { useTodayStr } from '../../../shared/hooks/useToday'
import { shiftDateStr } from '../../../shared/utils/dateUtils'
import { holidayLine } from '../../shop/norwayHolidays'
import { dateLine, datesOn, type YearlyDate } from '../../dates/dateRules'
import { useImportantDates } from '../../dates/hooks/useImportantDates'

/** The hourly points still inside today (the list wraps past midnight). */
function hoursLeftToday(hours: WeatherData['hours']) {
  const out: WeatherData['hours'] = []
  let prev = -1
  for (const h of hours) {
    const hr = Number(h.time.slice(0, 2))
    if (hr < prev) break
    out.push(h)
    prev = hr
  }
  return out
}

function weatherInput(w: WeatherData | undefined, rainSoon: string | null): BriefInput['weather'] {
  if (!w) return null
  const fromNow = hoursFromNow(w)
  const today = hoursLeftToday(fromNow)
  const temps = today.map(h => h.temp)
  const point = (h: WeatherData['hours'][number]) => ({ time: h.time, temp: h.temp, precip: h.precip })
  return {
    tempC: w.current.temp,
    label: weatherLabel(w.current.symbol),
    precipMm: w.current.precip1h,
    windMs: w.current.windSpeed,
    windDir: w.current.windDirection,
    highC: temps.length > 1 ? Math.max(...temps) : undefined,
    lowC: temps.length > 1 ? Math.min(...temps) : undefined,
    hours: today.map(point),
    ahead: fromNow.slice(0, 12).map(point),
    // `daily` starts at tomorrow (weatherApi skips today).
    tomorrow: w.daily[0] ? { label: weatherLabel(w.daily[0].symbol), minC: w.daily[0].min, maxC: w.daily[0].max, precipMm: w.daily[0].precip } : null,
    rainSoon,
  }
}

/** The important dates of a day, as the brief says them. */
const linesOn = (rows: readonly YearlyDate[], day: string) => datesOn(rows, day).map(d => dateLine(d, day))

function dayLabel(date: string): string {
  const days = differenceInCalendarDays(parseISO(date), new Date())
  if (days <= 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days < 7) return formatWeekday(parseISO(date), 'long')
  return formatDate(date)
}

/**
 * Assembles the rule-based daily brief (briefRules.ts) from data other screens
 * already load — no queries of its own beyond those shared hooks, so opening
 * Home costs nothing extra and the brief always agrees with the cards below it.
 * The one TMDB read is the shared next-episode query (cached, the same one
 * Daily's Watch next card uses), for one series only.
 */
export interface BriefFailure {
  /** What failed, as the card says it: "Couldn't load today's tasks." */
  text: string
  retry: () => void
  retrying: boolean
}

export interface BriefState {
  brief: DailyBrief
  /** The local hour the brief was built for (its time-of-day rules, alwaysShown). */
  hour: number
  /** The headline's reads (the day's tasks and schedule) are still on the way. */
  headlineLoading: boolean
  /** Sections whose reads are still on the way: each shows as its own data lands (THEME.md §5). */
  pending: ReadonlySet<BriefSectionId>
  /** Sections whose own read failed: one line with Try again in the section's place, never an empty answer. */
  failed: ReadonlyMap<BriefSectionId, BriefFailure>
  /** Sections a failed read leaves unsure (weather, rates, food, training, watch): shown or not, nothing to learn
   *  from — the layout memory skips them, or one weather hiccup would keep no room for Weather next time. */
  unsure: ReadonlySet<BriefSectionId>
  /** Sections that show already and may still change when a late outside read lands (the weather line, while the
   *  radar's rain line is on its way): they keep the room they took last time, so a longer line moves nothing. */
  late: ReadonlySet<BriefSectionId>
}

/** `labelled`: the card shows each section's name beside its lines, so they are worded for it (BriefInput.labelled). */
export function useDailyBrief(labelled: boolean): BriefState {
  const hour = useHourNow()
  const date = useTodayStr()

  const overview = useTodayOverview(date)
  const day = useDayTasks(date)
  // No room is kept for it and a failed read says nothing here: most days have none (its page says it).
  const { data: dates } = useImportantDates()
  const { data: weather, isLoading: weatherLoading, isError: weatherError } = useWeather()
  // The radar's rain line, read after Home has drawn: it joins the weather line when it lands, never holds it back.
  const { rain: rainSoon, pending: radarPending } = useWeatherExtras()
  const { data: currency, isLoading: currencyLoading, isError: currencyError } = useCurrencyRates()
  const training = useWeekTrainingStats()
  const { data: profile, isLoading: profileLoading, isError: profileError } = useAthleteProfile()
  const { data: nutrition, isLoading: nutritionLoading, isError: nutritionError } = useDayNutrition(date)
  const { targets } = useDayTargets()
  const { data: waterMl, isLoading: waterLoading, isError: waterError } = useWaterDay(date)
  const { data: tvEntries, isLoading: tvLoading, isError: tvError } = useTVSeries()
  const { data: movieEntries, isLoading: moviesLoading, isError: moviesError } = useMovies()

  // The series you touched last — the same next-episode query Daily's Watch next card uses.
  const current = useMemo(() => {
    let best: UserTVEntry | null = null
    for (const e of tvEntries ?? []) if (e.status === 'watching' && (!best || e.updated_at > best.updated_at)) best = e
    return best
  }, [tvEntries])
  const { data: nextEp, isLoading: nextEpLoading, isError: nextEpError } = useNextEpisode(current?.id ?? null, current?.tv_series.tmdb_id ?? null, current?.tv_series.number_of_episodes ?? null)

  const brief = useMemo(() => {
    const next = overview.nextUp
    const nt = overview.nextTraining
    const trainingToday = nt && nt.date === date ? nt : null
    const lastAt = training.lastWorkoutAt

    const input: BriefInput = {
      hour,
      today: date,
      holiday: holidayLine(date, labelled),
      dates: dates ? { today: linesOn(dates, date), tomorrow: linesOn(dates, shiftDateStr(date, 1)) } : null,
      weather: weatherInput(weather, rainSoon),
      // The same day list as Home's tasks card and Daily (useDayTasks). A failed read stays null: no task claims.
      tasks: day.ready ? {
        open: day.open.map(t => ({ title: t.title, priority: t.priority, overdue: isOverdueOn(t, date), dueTime: t.due_time ?? null })),
        doneToday: day.counts.done,
      } : null,
      failedReads: [
        ...(day.isError && !day.ready ? ['tasks' as const] : []),
        ...(!overview.isLoading && overview.scheduleError ? ['schedule' as const] : []),
      ],
      schedule: overview.isLoading || overview.scheduleError ? null : {
        next: next ? { title: next.title, startLabel: next.startLabel, startHour: next.startHour, inProgress: next.inProgress } : null,
        remainingCount: overview.upcoming.length,
      },
      training: {
        today: trainingToday ? { title: trainingToday.title, startTime: trainingToday.startTime } : null,
        next: nt && !trainingToday ? { title: nt.title, date: nt.date, dayLabel: dayLabel(nt.date) } : null,
        daysSinceLastWorkout: lastAt ? differenceInCalendarDays(new Date(), new Date(lastAt)) : null,
        weekSessions: training.hasData ? training.sessions : null,
        weekTarget: profile?.training_days_per_week ?? null,
      },
      say: num,
      labelled,
      nutrition: nutrition ? {
        kcal: nutrition.calories,
        kcalTarget: targets.calories,
        proteinG: nutrition.protein_g,
        proteinTarget: targets.protein,
        waterMl: waterMl ?? undefined,
        waterTarget: targets.water,
      } : null,
      watch: {
        next: current && nextEp ? {
          title: current.tv_series.title,
          tmdbId: current.tv_series.tmdb_id,
          season: nextEp.season,
          episode: nextEp.episode,
          episodeTitle: nextEp.episodeTitle,
          airDate: nextEp.airDate,
          caughtUp: nextEp.caughtUp,
        } : null,
        wishlist: [
          ...(movieEntries ?? []).filter(e => e.status === 'wishlist').map(e => ({ title: e.movie.title, tmdbId: e.movie.tmdb_id, mediaType: 'movie' as const, releaseDate: e.movie.release_date })),
          ...(tvEntries ?? []).filter(e => e.status === 'wishlist').map(e => ({ title: e.tv_series.title, tmdbId: e.tv_series.tmdb_id, mediaType: 'tv' as const, releaseDate: e.tv_series.first_air_date })),
        ],
      },
      nokTry: currency ? { rate: currency.primary.rate, changePct: currency.primary.changePct } : null,
    }
    return buildDailyBrief(input)
  }, [hour, date, dates, day.open, day.counts.done, day.ready, day.isError, overview, training, profile, weather, rainSoon, currency, nutrition, targets, waterMl, tvEntries, movieEntries, current, nextEp, labelled])

  // Each section shows once its own reads are in, never waiting for another's; the card keeps the room of the
  // ones still on the way (DailyBrief), so a section landing late doesn't push the cards under it.
  const tasksLoading = !day.ready && !day.isError
  const pending = useMemo(() => {
    const out = new Set<BriefSectionId>()
    if (tasksLoading) out.add('tasks')
    if (overview.isLoading) out.add('schedule')
    if (training.isLoading || profileLoading || overview.isLoading) out.add('training')
    if (weatherLoading) out.add('day')
    if (nutritionLoading || waterLoading) out.add('nutrition')
    if (tvLoading || moviesLoading || nextEpLoading) out.add('watch')
    if (currencyLoading) out.add('money')
    return out
  }, [tasksLoading, overview.isLoading, training.isLoading, profileLoading, weatherLoading, nutritionLoading, waterLoading,
    tvLoading, moviesLoading, nextEpLoading, currencyLoading])

  // The day's own reads: a failure says so where the section goes (its other reads answer as nothing to say).
  const { isError: tasksError, isFetching: tasksFetching, refetch: refetchTasks } = day
  const failed = useMemo(() => {
    const out = new Map<BriefSectionId, BriefFailure>()
    if (tasksError) out.set('tasks', { text: 'Couldn\'t load today\'s tasks.', retry: () => { void refetchTasks() }, retrying: tasksFetching })
    if (!overview.isLoading && overview.scheduleError) {
      out.set('schedule', { text: 'Couldn\'t load today\'s schedule.', retry: overview.refetchSchedule, retrying: overview.scheduleRetrying })
    }
    return out
  }, [tasksError, tasksFetching, refetchTasks, overview.isLoading, overview.scheduleError, overview.refetchSchedule, overview.scheduleRetrying])
  // A read that failed with nothing to show: its section's shown / not shown teaches the memory nothing.
  const unsure = useMemo(() => {
    const out = new Set<BriefSectionId>()
    if (training.isError || (profileError && profile === undefined)) out.add('training')
    if (weatherError && weather === undefined) out.add('day')
    if ((nutritionError && nutrition === undefined) || (waterError && waterMl === undefined)) out.add('nutrition')
    if ((tvError && tvEntries === undefined) || (moviesError && movieEntries === undefined) || (nextEpError && nextEp === undefined)) out.add('watch')
    if (currencyError && currency === undefined) out.add('money')
    return out
  }, [training.isError, profileError, profile, weatherError, weather, nutritionError, nutrition, waterError, waterMl,
    tvError, tvEntries, moviesError, movieEntries, nextEpError, nextEp, currencyError, currency])
  const late = useMemo(() => new Set<BriefSectionId>(radarPending && weather ? ['day'] : []), [radarPending, weather])
  return { brief, hour, headlineLoading: tasksLoading || overview.isLoading, pending, failed, unsure, late }
}
