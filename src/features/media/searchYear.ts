// Pure (scripts/verify-media-search.cjs), and apart from the search's other rules: Trakt's match sheet searches with it too.

/** A year at the end of a search, beside other words ("dune 2021"): TMDB takes it as a parameter of its own. */
export function yearInWords(query: string, thisYear = new Date().getFullYear()): { words: string; year: number } | null {
  const m = /^(.*\S)\s+\(?((?:19|20)\d\d)\)?$/.exec(query.trim())
  return m && Number(m[2]) <= thisYear + 5 ? { words: m[1], year: Number(m[2]) } : null
}
