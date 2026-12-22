// The weather's last answers live in memory, by position: where the phone was (`weatherReader`, weatherApi.ts).
// Signing out clears them with the rest of the account's state (security/accountState.ts → `forgetWeather`). This is a
// module of its own so the sign-out code, which the shell loads, does not load the weather's code: the one reader
// (useWeather.ts) registers how to forget, and until Home has asked for a forecast there is nothing to forget.

const forgetters = new Set<() => void>()

/** A holder of weather answers says how to drop them. */
export function onForgetWeather(forget: () => void): void {
  forgetters.add(forget)
}

/** Drops every weather answer held in memory (stored ones and reads under way). */
export function forgetWeather(): void {
  for (const forget of forgetters) forget()
}
