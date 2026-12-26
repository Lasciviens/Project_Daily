/**
 * A cover's line where films and shows stand together ("TV 2024 TMDB 6.8 (2.5k)"): a show's is the longest, so what
 * has no room on a small cover goes whole, the last part first — never half a word.
 */
export function MixedLine({ parts }: { parts: (string | null | undefined)[] }) {
  const said = parts.filter(p => p != null && p !== '')
  if (said.length === 0) return null
  return (
    <span title={said.join(' · ')} className="flex h-4 flex-wrap gap-x-1 overflow-hidden">
      {said.map(p => <span key={p} className="whitespace-nowrap">{p}</span>)}
    </span>
  )
}
