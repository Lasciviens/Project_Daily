import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ExternalLink, TriangleAlert, WandSparkles } from 'lucide-react'
import { platformInfo, type TgGame } from '../../testGameModel'
import type { SsCandidate, SsField, SsMediaChoice, SsPrefs } from '../../../scraper/ssTypes'
import type { MediaMode } from '../../../scraper/ssMediaCatalog'
import { ssGamePage, type ApplyResult } from '../../../scraper/ssApi'
import { withOverrides } from '../../../scraper/ssRules'
import { FIELD_MEDIA, decideMediaModes } from '../../../scraper/ssPlan'
import { useApplyScrape, useGameStorage, useStorageUsage } from '../../../scraper/useScrape'
import {
  applySummary, measuredCopyAverage, candidateLine, storageFor, choiceToPolicy, fieldRows, formToRom, handheldCategories, initialChoice, mediaRows, summaryText, writingChoice,
  type FieldChoice, type FieldRow, type SearchForm,
} from './tgScrapeModel'
import { TgBasisBadges, TgCandidateCover, TgFlagChips, TgScrapeCard, TgSwitch } from './TgScrapeParts'
import { SsAttribution } from '../../../scraper/SsAttribution'
import { TgScrapeFieldList } from './TgScrapeFieldList'
import { TgScrapeMediaGrid } from './TgScrapeMediaGrid'
import { TgScrapeRecord } from './TgScrapeRecord'
import { TgScrapeApplied } from './TgScrapeApplied'
import { TgScrapeStorageBanner, TgScrapeStorageLine } from './TgScrapeStorageLine'
import { mediaInfo } from '../../../scraper/ssMediaCatalog'
import { Button, Truncate, cx } from '../../../../../shared/ui'
import { GameThumb } from '../GameThumb'
import { TgPair } from './TgPair'

const MEDIA_FIELD: Record<string, SsField> = Object.fromEntries(Object.entries(FIELD_MEDIA).map(([f, t]) => [t, f as SsField]))

/**
 * One result against one game: compare every field, choose every file, see
 * everything else they know, then save exactly that. Starts from the saved
 * defaults ("What to save"); every choice here applies to this save only.
 * The save uses the SEARCH that found the result (its system and ROM info),
 * never a later edit of the form.
 */
export function TgScrapeReview({ game, candidate, prefs, searchForm, wide, onBack }: {
  game: TgGame | null
  candidate: SsCandidate
  prefs: SsPrefs
  searchForm: SearchForm
  wide: boolean
  onBack?: () => void
}) {
  const [titleRegion, setTitleRegion] = useState<string | null>(null)
  const [descLang, setDescLang] = useState<string | null>(null)
  // Compared with the picked title/description variant, as it will be saved.
  const effective = useMemo(() => withOverrides(candidate, { titleRegion, descriptionLang: descLang }), [candidate, titleRegion, descLang])
  const rows = useMemo(() => (game ? fieldRows(game, effective) : []), [game, effective])
  const mRows = useMemo(() => mediaRows(candidate, prefs), [candidate, prefs])

  // The starting point is what "Many games" would save with the same
  // settings: a field-backed type (box front → cover, …) is copied only when
  // its field will be written, any other only when the handheld has not
  // already uploaded that picture (decideMediaModes). Every change after that
  // is the owner's own.
  const [initial] = useState(() => {
    const init = game ? fieldRows(game, candidate) : []
    const ch = Object.fromEntries(init.map(r => [r.field, initialChoice(r, prefs.fields[r.field])])) as Partial<Record<SsField, FieldChoice>>
    const base = Object.fromEntries(mRows.map(r => [r.type, r.mode])) as Record<string, MediaMode>
    if (!game) return { choices: ch, modes: base }
    const fieldWrites = Object.fromEntries(init.filter(r => r.isImage).map(r => [r.field, ch[r.field] !== undefined && ch[r.field] !== 'keep' && !r.theirsEmpty]))
    const decided = decideMediaModes(
      mRows.filter(r => r.mode !== 'skip').map(r => ({ type: r.type, mode: r.mode === 'store' && r.canStore ? 'store' as const : 'on_demand' as const })),
      { explicit: false, fieldWrites, esdeCategories: handheldCategories(game) },
    )
    return { choices: ch, modes: { ...base, ...decided } }
  })
  const [choices, setChoices] = useState<Partial<Record<SsField, FieldChoice>>>(initial.choices)
  const [modes, setModes] = useState<Record<string, MediaMode>>(initial.modes)
  const [tokens, setTokens] = useState<Record<string, string>>(() => Object.fromEntries(mRows.map(r => [r.type, r.chosen.token])))
  const [snapshot, setSnapshot] = useState(prefs.snapshot)
  const [applied, setApplied] = useState<{ runId: string; result: ApplyResult; rows: FieldRow[] } | null>(null)
  const apply = useApplyScrape()
  const storage = useStorageUsage(!!game)
  const gameStorage = useGameStorage(game?.id ?? null)
  // Their normalized record (and the raw answer when kept) lands in the database.
  const recordBytes = useMemo(() => new Blob([JSON.stringify(candidate)]).size, [candidate])
  const rootRef = useRef<HTMLDivElement>(null)

  const modeOf = (type: string) => modes[type] ?? 'skip'
  // One decision per image: choosing to write a cover means copying the box
  // front, and taking the box front off "Copy" means the cover stays yours.
  const setChoice = (field: SsField, c: FieldChoice) => {
    setChoices(s => ({ ...s, [field]: c }))
    const type = FIELD_MEDIA[field]
    if (type && c !== 'keep' && modeOf(type) !== 'store') setModes(s => ({ ...s, [type]: 'store' }))
    // Keeping your own picture means its copy isn't needed: it goes online
    // (free), so Keep ↔ Fill moves the storage figure both ways.
    if (type && c === 'keep' && modeOf(type) === 'store') setModes(s => ({ ...s, [type]: 'on_demand' }))
  }
  const setMode = (type: string, m: MediaMode) => {
    setModes(s => ({ ...s, [type]: m }))
    const field = MEDIA_FIELD[type]
    if (field && m !== 'store') setChoices(s => ({ ...s, [field]: 'keep' }))
  }
  // Picking a variant is picking it to be saved; tapping it off again puts
  // the field back to the choice it had before (a peek never leaves Replace on).
  const [beforeVariant, setBeforeVariant] = useState<Partial<Record<'title' | 'description', FieldChoice>>>({})
  const pickVariant = (field: 'title' | 'description', key: string | null) => {
    const wasPicked = field === 'title' ? titleRegion != null : descLang != null
    if (field === 'title') setTitleRegion(key); else setDescLang(key)
    const row = rows.find(r => r.field === field)
    if (key && row) {
      if (!wasPicked) setBeforeVariant(b => ({ ...b, [field]: choices[field] ?? 'keep' }))
      setChoices(s => ({ ...s, [field]: writingChoice(row) }))
    } else if (!key && wasPicked) {
      setChoices(s => ({ ...s, [field]: beforeVariant[field] ?? 'keep' }))
      setBeforeVariant(b => ({ ...b, [field]: undefined }))
    }
  }

  const mediaPlan = mRows.map(r => ({ row: r, mode: modeOf(r.type), entry: r.entries.find(e => e.token === tokens[r.type]) ?? r.chosen }))
  const summary = applySummary(rows, choices, mediaPlan, prefs.imageScale, measuredCopyAverage(storage.data?.groups))
  const { now: storageNow, change: storageDelta } = storageFor(gameStorage.data, summary.store ? summary.bytes : 0, recordBytes, snapshot)
  const copyLabels = mediaPlan.filter(m => m.mode === 'store').map(m => mediaInfo(m.row.type).label.toLowerCase())
  const nothing = summary.fields === 0 && summary.store === 0 && summary.onDemand === 0 && !snapshot

  // Tell BEFORE saving when copies will not happen — in the Save bar itself,
  // which is the one thing always on screen.
  const budget = (storage.data?.budget_mb ?? prefs.budgetMb) * 1024 * 1024
  const copyBlock: 'migration' | 'budget' | null = !game || summary.store === 0 || storage.isLoading ? null
    : storage.data === null ? 'migration'
    : storage.data && storage.data.total + summary.bytes > budget ? 'budget'
    : null
  const storageNote = copyBlock === 'migration' ? 'Copies need migration 104 — until then these images are shown online instead.'
    : copyBlock === 'budget' && storage.data ? `Storage is at ${Math.round(storage.data.total / 1048576)} of ${Math.round(budget / 1048576)} MB — copies that do not fit are shown online instead.`
    : null

  const save = () => {
    if (!game) return
    const fields = Object.fromEntries(rows.map(r => [r.field, choiceToPolicy(choices[r.field] ?? 'keep')])) as Record<SsField, 'fill' | 'replace' | 'skip'>
    const media: SsMediaChoice[] = mediaPlan
      .filter(m => m.mode !== 'skip')
      .map(m => ({ type: m.row.type, token: m.entry.token, mode: m.mode === 'store' ? 'store' : 'on_demand' }))
    apply.mutate({
      game_id: game.id, jeu_id: candidate.jeu_id, system: searchForm.system || candidate.system.id,
      rom: searchForm.useRom ? formToRom(searchForm) : null, fields, media, matched_by: candidate.matched_by,
      overrides: { title_region: titleRegion, description_lang: descLang },
      // The full-record switch applies to this save only (the budget can
      // never be raised this way — the server reads the saved one).
      ...(snapshot !== prefs.snapshot ? { prefs: { ...prefs, snapshot } } : {}),
    }, {
      onSuccess: (r) => {
        setApplied({ runId: r.run_id, result: r.result, rows })
        // The Saved screen starts at its heading, not at the old scroll depth.
        requestAnimationFrame(() => rootRef.current?.closest<HTMLElement>('.scroll-y, [data-app-scroller]')?.scrollTo({ top: 0 }))
      },
    })
  }

  if (applied && game) {
    return (
      <Scroller wide={wide}>
        <div ref={rootRef}>
          <TgScrapeApplied game={game} runId={applied.runId} result={applied.result} rows={applied.rows} onBack={onBack} onAgain={() => setApplied(null)} />
        </div>
      </Scroller>
    )
  }

  const saveBar = game && (
    <div className="flex flex-col gap-1.5">
      {storageNote && (
        <p className="flex items-start gap-1.5 text-meta text-danger">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden /> {storageNote}
        </p>
      )}
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <TgScrapeStorageLine now={storageNow} change={storageDelta} />
          {/* The save bar stays one size: a cut summary opens a bubble. */}
          <Truncate as="p" lines={2} reveal="popover" className="text-meta tabular-nums text-fg-2">
            {`${summaryText(summary, copyBlock)}${snapshot ? ' · raw answer kept' : ''}`}
          </Truncate>
        </div>
        <Button variant="primary" icon={<WandSparkles className={cx(apply.isPending && 'animate-pulse')} />} onClick={save} disabled={apply.isPending || nothing} className="shrink-0">{apply.isPending ? 'Saving…' : 'Save'}</Button>
      </div>
    </div>
  )

  const body = (
    <div ref={rootRef} className="flex flex-col gap-3">
      <section className="card @container relative p-3 sm:p-4">
        <div className="@[40rem]:flex @[40rem]:items-start @[40rem]:gap-5">
          {game && (
            <TgPair
              className="@[40rem]:w-[19rem] @[40rem]:shrink-0" size="h-48 @[40rem]:h-36"
              yours={{
                cover: <GameThumb game={game} fit="contain" className="h-full w-full !rounded-md" />,
                text: <><Truncate lines={2} className="text-body font-semibold text-fg">{game.title}</Truncate><Truncate className="text-meta text-fg-muted">{platformInfo(game.platformKey).name}</Truncate></>,
              }}
              theirs={{
                cover: <TgCandidateCover candidate={candidate} regions={prefs.regions} width={360} className="h-full w-full overflow-hidden rounded-md" />,
                text: <><Truncate lines={2} className="text-body font-semibold text-fg">{String(effective.values.title ?? `#${candidate.jeu_id}`)}</Truncate><Truncate className="text-meta text-fg-muted">{candidateLine(candidate) || '—'}</Truncate></>,
              }}
            />
          )}
          <div className={cx('flex min-w-0 gap-4 @[40rem]:flex-1', game && 'mt-3 border-t border-line pt-3 @[40rem]:mt-0 @[40rem]:border-0 @[40rem]:pt-0')}>
            {!game && <TgCandidateCover candidate={candidate} regions={prefs.regions} width={360} className="h-[150px] w-[112px] shrink-0 overflow-hidden rounded-md bg-surface-2" />}
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
              <h2 className={cx('text-title font-bold text-fg', game && 'sr-only @[40rem]:not-sr-only')}>{String(effective.values.title ?? `#${candidate.jeu_id}`)}</h2>
              {/* Under the pair on a phone, which says the console and the year already. */}
              {game && candidate.values.publisher && <p className="text-meta text-fg-muted @[40rem]:hidden">{candidate.values.publisher}</p>}
              <p className={cx('text-meta text-fg-muted', game && 'hidden @[40rem]:block')}>{[candidateLine(candidate), candidate.values.publisher].filter(Boolean).join(' · ') || '—'}</p>
              <div className="flex flex-wrap gap-1"><TgBasisBadges basis={candidate.matched_by} /><TgFlagChips flags={candidate.flags} /></div>
              {candidate.rom?.filename && (
                <Truncate as="p" lines={2} className="break-all font-mono text-micro text-fg-muted">{`Dump: ${candidate.rom.filename}`}</Truncate>
              )}
              <a href={ssGamePage(candidate.jeu_id)} target="_blank" rel="noreferrer" className="inline-flex min-h-[32px] items-center gap-1 text-meta font-semibold text-accent-600 hover:underline [@media(pointer:coarse)]:min-h-[44px]">
                ScreenScraper #{candidate.jeu_id} <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            </div>
          </div>
        </div>
      </section>

      {game ? (
        <TgScrapeCard title="Fields" aside={<span className="text-meta text-fg-muted">yours → theirs</span>}>
          <TgScrapeFieldList
            game={game} candidate={candidate} rows={rows} choices={choices} onChoice={setChoice} mediaModeOf={modeOf} tokens={tokens}
            names={candidate.names} synopses={candidate.synopses}
            titleRegion={titleRegion} descLang={descLang} onTitleRegion={k => pickVariant('title', k)} onDescLang={k => pickVariant('description', k)}
          />
        </TgScrapeCard>
      ) : (
        <p className="card p-4 text-body text-fg-muted">Pick a game to compare its fields and save this result to it.</p>
      )}

      <TgScrapeCard title={`Artwork & files · ${candidate.media.length}`}>
        <TgScrapeMediaGrid
          candidate={candidate} rows={mRows} modes={modes} tokens={tokens}
          onMode={setMode} onToken={(t, k) => setTokens(s => ({ ...s, [t]: k }))}
          readOnly={!game} imageScale={prefs.imageScale} measuredAvg={measuredCopyAverage(storage.data?.groups)}
        />
      </TgScrapeCard>

      {game && <TgScrapeStorageBanner now={storageNow} change={storageDelta} copyLabels={copyLabels} online={summary.onDemand} />}

      <TgScrapeCard title="Everything else">
        {game && (
          <div className="mb-2 border-b border-line pb-2">
            <TgSwitch on={snapshot} onChange={setSnapshot} label="Also keep their raw answer" hint="Everything below (titles, dates, rating boards, dumps, hacks, tips) is always kept. This adds ScreenScraper's unprocessed answer too — in the database, not in storage." />
          </div>
        )}
        <TgScrapeRecord candidate={candidate} />
      </TgScrapeCard>

      <SsAttribution className="px-1" />
    </div>
  )

  if (wide) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="scroll-y -m-1 min-h-0 overflow-y-auto flex-1 overscroll-contain p-1 pb-4">{body}</div>
        {saveBar && <div className="card mt-2 shrink-0 px-4 py-2.5 shadow-menu">{saveBar}</div>}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {body}
      {saveBar && (
        // Full-bleed and opaque. <main> keeps the tab bar's room and 16px more
        // as its own padding, which a sticky box stops at: on a phone the bar
        // goes down those 16px and stands on the tab bar.
        <div className="sticky bottom-0 z-[2] -mx-4 border-t border-line bg-canvas px-4 py-2.5 shadow-[0_40px_0_0_rgb(var(--canvas))] max-md:-bottom-4 sm:-mx-6 sm:px-6 [@media(pointer:coarse)_and_(max-height:499px)]:-bottom-4">
          {saveBar}
        </div>
      )}
    </div>
  )
}

function Scroller({ wide, children }: { wide: boolean; children: ReactNode }) {
  return wide ? <div className="scroll-y -m-1 min-h-0 overflow-y-auto flex-1 overscroll-contain p-1 pb-4">{children}</div> : <>{children}</>
}
