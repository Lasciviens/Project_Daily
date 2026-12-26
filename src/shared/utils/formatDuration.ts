// How long something is, one way in the whole app (THEME §11): "1h 30m", "45m", "2h", "40s", "1m 30s" — no leading zeros, no
// empty parts. "min" stays only where minutes are the unit itself and stay minutes: a wait for the bus, a goal of 30 min.

export function formatDurationMinutes(mins: number): string {
  const total = Math.round(mins), h = Math.floor(total / 60), m = total % 60
  if (h <= 0) return `${Math.max(0, m)}m`
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

/** To the minute; a length under a minute keeps its seconds. */
export function formatDurationSeconds(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  return s > 0 && s < 60 ? `${s}s` : formatDurationMinutes(s / 60)
}

/** To the second, for a rest or a set: "45s", "1m 30s", "3m"; from an hour on to the minute. */
export function formatSeconds(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  if (s >= 3600) return formatDurationMinutes(Math.floor(s / 60))
  return s % 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s / 60}m`
}

export function formatDurationBetween(startIso: string | null, endIso: string | null): string {
  if (!startIso || !endIso) return '—'
  return formatDurationMinutes((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60_000)
}
