/**
 * One of a list, drawn uniformly, or null when it is empty. The last one drawn (by `keyOf`) is left out when there is
 * anything else, so a second press always lands somewhere new. `rand` is injectable for tests.
 */
export function pickRandom<T, K>(list: readonly T[], keyOf: (item: T) => K, last: K | null = null, rand: () => number = Math.random): T | null {
  const pool = list.length > 1 && last != null ? list.filter(x => keyOf(x) !== last) : list
  if (pool.length === 0) return null
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]
}
