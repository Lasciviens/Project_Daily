import { igdbImage, type ScoredCandidate } from '../../../igdb/igdbMatch'
import { Truncate } from '../../../../../shared/ui'
import type { Tone } from '../../../../../shared/ui/Tone'

const CONFIDENCE: Record<ScoredCandidate['confidence'], { label: string; tone: Tone; title: string }> = {
  exact: { label: 'Exact', tone: 'success', title: 'Same title on the same platform or year, and no other game like it' },
  likely: { label: 'Likely', tone: 'info', title: 'Close — check it before saving' },
  unsure: { label: 'Unsure', tone: 'danger', title: 'The title or platform differs — probably another game' },
}

/** One fact of the result: agreeing, differing, or only said. */
function Chip({ children, agrees, title }: { children: string; agrees?: boolean | null; title?: string }) {
  return <span data-tone={agrees === true ? 'success' : agrees === false ? 'danger' : 'neutral'} title={title} className="tone-pill"><Truncate>{children}</Truncate></span>
}

export interface IgdbOurs { title: string; platform: string; year: number | null }

const MARK = { good: '✓', close: '≈', bad: '✗', unknown: '?' } as const
type MarkKind = keyof typeof MARK
const MARK_CLS: Record<MarkKind, string> = {
  good: 'text-success', close: 'text-fg', bad: 'text-danger', unknown: 'text-fg-muted',
}

/** What agreed and what didn't: title, platform and year, yours beside IGDB's. */
function Comparison({ c, ours }: { c: ScoredCandidate; ours: IgdbOurs }) {
  const titleKind: MarkKind = c.titleMatch === 'same' ? 'good' : c.titleMatch === 'weak' ? 'bad' : 'close'
  const titleNote = c.titleMatch === 'same' ? 'same title' : c.titleMatch === 'subtitle' ? 'same game name, subtitle differs' : c.titleMatch === 'close' ? `similar (${Math.round(c.titleScore * 100)} %)` : `different (${Math.round(c.titleScore * 100)} %)`
  const viaAlt = c.matchedName && c.matchedName !== c.name ? ` · matched IGDB's other name “${c.matchedName}”` : ''
  const platKind: MarkKind = c.platformMatch === true ? 'good' : c.platformMatch === false ? 'bad' : 'unknown'
  const platNote = c.platformMatch === true ? `on ${ours.platform}` : c.platformMatch === false ? `IGDB lists ${c.platformNames.slice(0, 3).join(', ') || 'other platforms'}` : 'IGDB lists no platform we can compare'
  const yearKind: MarkKind = c.yearMatch === true ? (c.yearDiff === 0 ? 'good' : 'close') : c.yearMatch === false ? 'bad' : 'unknown'
  const yearNote = c.year && ours.year ? (c.yearDiff === 0 ? `${c.year}` : `${c.year} vs your ${ours.year}`) : c.year ? `${c.year} (you have no year)` : 'IGDB has no date'
  const rows: [string, MarkKind, string][] = [
    ['Title', titleKind, titleNote + viaAlt],
    ['Platform', platKind, platNote],
    ['Year', yearKind, yearNote],
  ]
  return (
    <span className="mt-1 grid grid-cols-[4.2rem_1rem_minmax(0,1fr)] gap-x-1 text-meta leading-snug">
      {rows.map(([label, kind, note]) => (
        <span key={label} className="contents">
          <span className="text-fg-muted">{label}</span>
          <span aria-hidden className={`font-bold ${MARK_CLS[kind]}`}>{MARK[kind]}</span>
          <span className="min-w-0"><span className="sr-only">{kind === 'good' ? 'matches' : kind === 'close' ? 'close' : kind === 'bad' ? 'does not match' : 'unknown'}: </span>{note}</span>
        </span>
      ))}
    </span>
  )
}

/** One IGDB result: cover, name, year, platform agreement and how sure the match is. */
export function TgIgdbCandidate({ c, ours }: { c: ScoredCandidate; ours?: IgdbOurs }) {
  const conf = CONFIDENCE[c.confidence]
  const cover = igdbImage(c.coverId, 'thumb')
  const platformText = c.platformNames.slice(0, 2).join(', ') + (c.platformNames.length > 2 ? ` +${c.platformNames.length - 2}` : '')
  return (
    <span className="flex min-w-0 items-start gap-2">
      <span className="mt-0.5 h-9 w-[1.6875rem] shrink-0 overflow-hidden rounded bg-surface-2">
        {cover && <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" />}
      </span>
      <span className="min-w-0">
        <Truncate lines={2} className="text-body leading-snug">{c.name}</Truncate>
        <span className="mt-0.5 flex flex-wrap gap-1">
          <span data-tone={conf.tone} title={conf.title} className="tone-pill">{conf.label}</span>
          {c.year ? <Chip agrees={c.yearMatch}>{String(c.year)}</Chip> : null}
          {platformText && <Chip agrees={c.platformMatch} title={c.platformNames.join(', ')}>{platformText}</Chip>}
          {c.type && !/main/i.test(c.type) && <Chip>{c.type}</Chip>}
        </span>
        {ours && <Comparison c={c} ours={ours} />}
      </span>
    </span>
  )
}
