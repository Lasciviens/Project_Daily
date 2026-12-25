import { useState } from 'react'
import type { TgGame } from '../../testGameModel'
import type { SsCandidate, SsField, SsLocalized } from '../../../scraper/ssTypes'
import type { MediaMode } from '../../../scraper/ssMediaCatalog'
import { FIELD_MEDIA, sameValue } from '../../../scraper/ssPlan'
import { pickMediaEntry } from '../../../scraper/ssRules'
import { display, type FieldChoice, type FieldRow } from './tgScrapeModel'
import { TgSegmented, TgSsMedia } from './TgScrapeParts'
import { Truncate, cx } from '../../../../../shared/ui'

const LONG = 180
const CHOICE = 'min-h-[30px] min-w-[40px] rounded-control border px-2 text-micro font-semibold uppercase [@media(pointer:coarse)]:min-h-[38px]'
const CHOSEN = 'border-accent-500/50 bg-accent-50 text-accent-700'

function Value({ v, field, muted, clamp }: { v: unknown; field: SsField; muted?: boolean; clamp?: boolean }) {
  const text = display(v, field)
  const [open, setOpen] = useState(false)
  const long = clamp && text.length > LONG
  return (
    <span className={cx('block min-w-0 break-words text-body', muted ? 'text-fg-muted' : 'text-fg')}>
      {long && !open ? `${text.slice(0, LONG)}…` : text}
      {long && (
        // Inline so the line box keeps its height; the ::after extends the tap target.
        <button type="button" onClick={() => setOpen(o => !o)} className="relative ml-1 inline text-meta font-semibold text-accent-600 after:absolute after:-inset-x-2 after:-inset-y-3 after:content-['']">
          {open ? 'Less' : 'More'}
        </button>
      )}
    </span>
  )
}

/** Variant chips for the title (regions) or the description (languages).
 *  With nothing picked, the variant shown by default (your language order)
 *  is marked, so "which one am I reading?" always has an answer. */
function Variants({ list, value, shown, onPick, label }: { list: SsLocalized[]; value: string | null; shown: unknown; onPick: (k: string | null) => void; label: string }) {
  if (list.length < 2) return null
  const defaultKey = value == null ? list.find(v => v.text === String(shown ?? ''))?.key ?? null : null
  return (
    <div role="radiogroup" aria-label={label} className="mt-1.5 flex flex-wrap items-center gap-1">
      {list.map(v => {
        const picked = value === v.key
        const isDefault = defaultKey === v.key
        return (
          <button
            key={v.key} type="button" role="radio" aria-checked={picked || isDefault} title={v.text}
            onClick={() => onPick(picked ? null : v.key)}
            className={cx(CHOICE, picked ? CHOSEN : isDefault ? 'border-line-strong bg-surface text-fg' : 'border-line bg-surface-2 text-fg-2')}
          >
            {v.key}
          </button>
        )
      })}
      {defaultKey && <span className="ml-1 text-micro text-fg-muted">showing {defaultKey.toUpperCase()} (your order)</span>}
    </div>
  )
}

/** Yours and theirs as pictures — the one decision that is purely visual. */
function ImagePair({ current, candidate, type, token, fromHandheld }: { current: unknown; candidate: SsCandidate; type: string; token: string | undefined; fromHandheld?: boolean }) {
  const entry = candidate.media.find(m => m.token === token && m.type === type) ?? pickMediaEntry(candidate.media, type, [])
  // Big enough to compare on a phone: half its row each, up to 10rem.
  const box = 'relative block h-28 min-w-0 max-w-[10rem] flex-1 overflow-hidden rounded-row border border-line bg-surface-2'
  return (
    <div className="mt-1 flex items-center gap-2">
      <span className={box} title={fromHandheld ? 'Yours — from the handheld (ES-DE)' : 'Yours'}>
        {fromHandheld && <span className="absolute inset-x-0 bottom-0 z-[1] bg-scrim/75 px-0.5 text-center text-micro font-semibold text-white">handheld</span>}
        {typeof current === 'string' && current
          ? <img src={current} alt="Yours" loading="lazy" className="h-full w-full object-contain" />
          : <span className="grid h-full place-items-center text-meta text-fg-faint">None</span>}
      </span>
      <span aria-hidden className="shrink-0 text-meta text-fg-faint">→</span>
      <TgSsMedia candidate={candidate} entry={entry ?? null} width={200} className={box} alt="Theirs" />
    </div>
  )
}

/**
 * Field by field: the label and its Keep / Fill / Replace on one line, yours
 * and theirs underneath (pictures for image fields). Fill only exists where
 * yours is empty, Replace only where it is not. Identical fields and fields
 * they have nothing for fold into one line each.
 */
export function TgScrapeFieldList({ candidate, rows, choices, onChoice, mediaModeOf, tokens, names, synopses, titleRegion, descLang, onTitleRegion, onDescLang }: {
  game: TgGame
  candidate: SsCandidate
  rows: FieldRow[]
  choices: Partial<Record<SsField, FieldChoice>>
  onChoice: (field: SsField, c: FieldChoice) => void
  mediaModeOf: (type: string) => MediaMode
  tokens: Record<string, string>
  names: SsLocalized[]
  synopses: SsLocalized[]
  titleRegion: string | null
  descLang: string | null
  onTitleRegion: (k: string | null) => void
  onDescLang: (k: string | null) => void
}) {
  const [showSame, setShowSame] = useState(false)
  const [showNothing, setShowNothing] = useState(false)
  const isSame = (r: FieldRow) => !r.isImage && sameValue(r.current, r.theirs)
  // A title or description with other regions/languages stays in view even
  // when it matches yours: its variant chips are the point.
  const hasVariants = (r: FieldRow) => (r.field === 'title' && names.length > 1) || (r.field === 'description' && synopses.length > 1)
  const folds = (r: FieldRow) => isSame(r) && !hasVariants(r)
  const offered = rows.filter(r => !r.theirsEmpty)
  const same = offered.filter(folds)
  const nothing = rows.filter(r => r.theirsEmpty)
  const shown = [...offered.filter(r => !folds(r)), ...(showSame ? same : []), ...(showNothing ? nothing : [])]

  return (
    <div className="flex flex-col divide-y divide-line">
      {shown.map(r => {
        const choice = choices[r.field] ?? 'keep'
        const type = FIELD_MEDIA[r.field]
        const rowSame = isSame(r)
        const options: { value: FieldChoice; label: string }[] = [
          { value: 'keep', label: 'Keep' },
          r.currentEmpty ? { value: 'fill', label: 'Fill' } : { value: 'replace', label: 'Replace' },
        ]
        return (
          <div key={r.field} className="py-2.5">
            <div className="flex min-h-[36px] items-center justify-between gap-2">
              <Truncate className="text-body font-semibold text-fg" fullText={rowSame ? `${r.label} · same as yours` : r.label}>
                {r.label}
                {rowSame && <span className="ml-1.5 text-micro font-normal text-fg-muted">same as yours</span>}
              </Truncate>
              {!r.theirsEmpty && !rowSame && (
                <TgSegmented size="sm" label={`${r.label}: what to do`} value={choice} options={options} onChange={c => onChoice(r.field, c)} />
              )}
            </div>
            {r.isImage && type ? (
              <>
                {!r.theirsEmpty && <ImagePair current={r.current} candidate={candidate} type={type} token={tokens[type]} fromHandheld={r.fromHandheld} />}
                {!r.theirsEmpty && choice !== 'keep' && mediaModeOf(type) !== 'store' && (
                  <p className="mt-1 text-meta text-fg-muted">Their image is set to Online below — switch it to Copy to use it here.</p>
                )}
              </>
            ) : (
              <div className="mt-0.5 grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-2 gap-y-0.5">
                <span className="pt-px text-micro uppercase tracking-[0.06em] text-fg-muted">Yours</span>
                <Value v={r.current} field={r.field} muted clamp />
                <span className="pt-px text-micro uppercase tracking-[0.06em] text-fg-muted">Theirs</span>
                <Value v={r.theirs} field={r.field} clamp />
              </div>
            )}
            {r.field === 'title' && <Variants list={names} value={titleRegion} shown={r.theirs} onPick={onTitleRegion} label="Title variant" />}
            {r.field === 'description' && <Variants list={synopses} value={descLang} shown={r.theirs} onPick={onDescLang} label="Description language" />}
          </div>
        )
      })}
      {same.length > 0 && (
        <button type="button" onClick={() => setShowSame(s => !s)} className="min-h-[44px] pt-2 text-left text-meta">
          <span className="text-fg-muted">Same as yours: {same.map(r => r.label).join(', ')} </span>
          <span className="font-semibold text-accent-600">{showSame ? 'Hide' : 'Show'}</span>
        </button>
      )}
      {nothing.length > 0 && (
        <button type="button" onClick={() => setShowNothing(s => !s)} className="min-h-[44px] text-left text-meta">
          <span className="text-fg-muted">They have nothing for: {nothing.map(r => r.label).join(', ')} </span>
          <span className="font-semibold text-accent-600">{showNothing ? 'Hide' : 'Show'}</span>
        </button>
      )}
    </div>
  )
}
